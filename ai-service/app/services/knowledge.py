"""Store knowledge base: add documents, index them, and search them (hybrid RAG).

Adding a document is quick: the text is extracted and saved with status
``processing``. Splitting and embedding run in the background (``KnowledgeIndexer``),
then the status becomes ``ready`` or ``failed`` with a reason.

Search combines two rankings with reciprocal rank fusion (RRF):

* meaning: cosine distance between the query's embedding and each chunk's
* keywords: Postgres full-text search (exact product names, SKUs, policy terms)

A chunk that is only a weak meaning match (beyond ``KB_MAX_DISTANCE``) is dropped
unless keyword search found it too, so unrelated text isn't passed to the model.
"""

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.exceptions import AIUnavailableError, NotFoundError, ValidationAppError
from app.knowledge.chunking import chunk_text
from app.memory.embeddings import EmbeddingProvider
from app.models.enums import KnowledgeSourceType, KnowledgeStatus
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.services.memory_pipeline import SessionFactory

logger = logging.getLogger(__name__)

_EMBED_BATCH = 64
_CANDIDATES = 20  # per ranking, before fusion
_RRF_K = 60


@dataclass(frozen=True, slots=True)
class SearchHit:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    document_title: str
    heading: str | None
    content: str
    score: float
    distance: float | None
    keyword_match: bool


class KnowledgeService:
    def __init__(
        self, session: AsyncSession, embeddings: EmbeddingProvider, settings: Settings
    ) -> None:
        self._session = session
        self._embeddings = embeddings
        self._settings = settings

    # --- documents ------------------------------------------------------------------

    async def list_documents(self, store_id: str) -> Sequence[KnowledgeDocument]:
        rows = await self._session.scalars(
            select(KnowledgeDocument)
            .where(KnowledgeDocument.store_id == store_id)
            .order_by(KnowledgeDocument.created_at.desc())
        )
        return rows.all()

    async def get_document(self, store_id: str, document_id: uuid.UUID) -> KnowledgeDocument:
        document = await self._session.scalar(
            select(KnowledgeDocument).where(
                KnowledgeDocument.id == document_id, KnowledgeDocument.store_id == store_id
            )
        )
        if document is None:
            raise NotFoundError("Document not found.")
        return document

    async def create_document(
        self,
        store_id: str,
        *,
        title: str,
        text: str,
        source_type: KnowledgeSourceType,
        source_ref: str | None,
    ) -> KnowledgeDocument:
        text = text.strip()
        if not text:
            raise ValidationAppError("The document has no text.")
        if len(text) > self._settings.kb_max_document_chars:
            raise ValidationAppError(
                "The document is too long.",
                details={"max_chars": self._settings.kb_max_document_chars},
            )
        document = KnowledgeDocument(
            store_id=store_id,
            title=title.strip()[:300] or "Untitled",
            source_type=source_type,
            source_ref=source_ref[:2000] if source_ref else None,
            status=KnowledgeStatus.PROCESSING,
            content=text,
            char_count=len(text),
        )
        self._session.add(document)
        await self._session.commit()
        await self._session.refresh(document)
        return document

    async def mark_reindex(self, store_id: str, document_id: uuid.UUID) -> KnowledgeDocument:
        document = await self.get_document(store_id, document_id)
        document.status = KnowledgeStatus.PROCESSING
        document.error = None
        await self._session.commit()
        await self._session.refresh(document)
        return document

    async def delete_document(self, store_id: str, document_id: uuid.UUID) -> None:
        document = await self.get_document(store_id, document_id)
        await self._session.delete(document)  # chunks cascade in the database
        await self._session.commit()

    async def delete_store(self, store_id: str) -> int:
        """Remove every document of a store (store deleted in the dashboard)."""
        result = await self._session.execute(
            delete(KnowledgeDocument).where(KnowledgeDocument.store_id == store_id)
        )
        await self._session.commit()
        return result.rowcount or 0

    # --- search ---------------------------------------------------------------------

    async def search(
        self, store_id: str, query: str, *, limit: int | None = None
    ) -> list[SearchHit]:
        limit = limit or self._settings.kb_search_limit
        query = query.strip()[:1000]
        if not query:
            return []
        ready = KnowledgeDocument.status == KnowledgeStatus.READY
        base = (
            select(KnowledgeChunk, KnowledgeDocument.title)
            .join(KnowledgeDocument, KnowledgeDocument.id == KnowledgeChunk.document_id)
            .where(KnowledgeChunk.store_id == store_id, ready)
        )

        semantic: list[tuple[KnowledgeChunk, str, float]] = []
        try:
            [vector] = await self._embeddings.embed([query])
            distance = KnowledgeChunk.embedding.cosine_distance(vector).label("distance")
            rows = await self._session.execute(
                base.add_columns(distance).order_by(distance).limit(_CANDIDATES)
            )
            semantic = [(r[0], r[1], float(r[2])) for r in rows.all()]
        except AIUnavailableError:
            logger.warning("knowledge search: embeddings unavailable, keyword search only")

        tsquery = func.websearch_to_tsquery("english", query)
        rank = func.ts_rank_cd(KnowledgeChunk.search_vector, tsquery).label("rank")
        rows = await self._session.execute(
            base.add_columns(rank)
            .where(KnowledgeChunk.search_vector.op("@@")(tsquery))
            .order_by(rank.desc())
            .limit(_CANDIDATES)
        )
        keyword = [(r[0], r[1]) for r in rows.all()]
        keyword_ids = {chunk.id for chunk, _ in keyword}

        scores: dict[uuid.UUID, float] = {}
        found: dict[uuid.UUID, tuple[KnowledgeChunk, str]] = {}
        distances: dict[uuid.UUID, float] = {}
        for position, (chunk, title, dist) in enumerate(semantic):
            distances[chunk.id] = dist
            if dist > self._settings.kb_max_distance and chunk.id not in keyword_ids:
                continue
            scores[chunk.id] = scores.get(chunk.id, 0.0) + 1 / (_RRF_K + position + 1)
            found[chunk.id] = (chunk, title)
        for position, (chunk, title) in enumerate(keyword):
            scores[chunk.id] = scores.get(chunk.id, 0.0) + 1 / (_RRF_K + position + 1)
            found[chunk.id] = (chunk, title)

        best = sorted(scores, key=scores.__getitem__, reverse=True)[:limit]
        return [
            SearchHit(
                chunk_id=cid,
                document_id=found[cid][0].document_id,
                document_title=found[cid][1],
                heading=found[cid][0].heading,
                content=found[cid][0].content,
                score=round(scores[cid], 5),
                distance=distances.get(cid),
                keyword_match=cid in keyword_ids,
            )
            for cid in best
        ]

    async def record_usage(self, document_ids: set[uuid.UUID]) -> None:
        if not document_ids:
            return
        await self._session.execute(
            update(KnowledgeDocument)
            .where(KnowledgeDocument.id.in_(document_ids))
            .values(times_used=KnowledgeDocument.times_used + 1)
        )
        await self._session.commit()


class KnowledgeIndexer:
    """Background half: split a document into chunks, embed them, save them."""

    def __init__(
        self, session_factory: SessionFactory, embeddings: EmbeddingProvider, settings: Settings
    ) -> None:
        self._session_factory = session_factory
        self._embeddings = embeddings
        self._settings = settings

    async def index(self, document_id: uuid.UUID) -> None:
        async with self._session_factory() as session:
            row = (
                await session.execute(
                    select(KnowledgeDocument.store_id, KnowledgeDocument.content).where(
                        KnowledgeDocument.id == document_id
                    )
                )
            ).first()
            if row is None:  # deleted before indexing started
                return
            store_id, text = row
            await session.commit()  # don't hold a transaction open during embedding calls
            try:
                chunks = chunk_text(
                    text,
                    max_tokens=self._settings.kb_chunk_tokens,
                    overlap_tokens=self._settings.kb_chunk_overlap_tokens,
                )
                vectors: list[list[float]] = []
                for start in range(0, len(chunks), _EMBED_BATCH):
                    batch = chunks[start : start + _EMBED_BATCH]
                    vectors += await self._embeddings.embed(
                        [f"{c.heading}\n{c.content}" if c.heading else c.content for c in batch]
                    )
            except AIUnavailableError:
                await self._fail(
                    session, document_id, "Indexing failed: the AI service is unavailable."
                )
                return
            except Exception:
                logger.exception("knowledge indexing failed")
                await self._fail(session, document_id, "Indexing failed unexpectedly.")
                return

            document = await session.get(KnowledgeDocument, document_id)
            if document is None:
                return
            await session.execute(
                delete(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id)
            )
            session.add_all(
                KnowledgeChunk(
                    document_id=document_id,
                    store_id=store_id,
                    position=chunk.position,
                    heading=chunk.heading,
                    content=chunk.content,
                    token_count=chunk.token_count,
                    embedding=vector,
                )
                for chunk, vector in zip(chunks, vectors, strict=True)
            )
            document.status = KnowledgeStatus.READY
            document.error = None
            document.chunk_count = len(chunks)
            await session.commit()
            logger.info(
                "knowledge document indexed",
                extra={"fields": {"document_id": str(document_id), "chunks": len(chunks)}},
            )

    async def _fail(self, session: AsyncSession, document_id: uuid.UUID, reason: str) -> None:
        await session.rollback()
        document = await session.get(KnowledgeDocument, document_id)
        if document is not None:
            document.status = KnowledgeStatus.FAILED
            document.error = reason
            await session.commit()
