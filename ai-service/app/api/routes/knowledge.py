"""A store's knowledge base (store-level: X-Store-Id, no shopper).

Documents are added from an uploaded file, a public web page or pasted text. They
are indexed in the background: poll GET /knowledge/documents/{id} until ``status``
is ``ready`` (or ``failed``, with ``error``).
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile, status

from app.api.dependencies import (
    EmbeddingsDep,
    KnowledgeServiceDep,
    SettingsDep,
    StoreIdDep,
    get_session_factory,
    get_task_runner,
)
from app.core.background import TaskRunner
from app.core.exceptions import AudioTooLargeError, ValidationAppError
from app.knowledge.extract import extract_file, html_title, html_to_text, normalise
from app.knowledge.fetch import fetch_page
from app.models.enums import KnowledgeSourceType
from app.models.knowledge import KnowledgeDocument
from app.schemas.knowledge import (
    KnowledgeDocumentResponse,
    KnowledgeSearchHit,
    KnowledgeSearchRequest,
    KnowledgeSearchResponse,
    KnowledgeTextRequest,
    KnowledgeUrlRequest,
)
from app.services.knowledge import KnowledgeIndexer, KnowledgeService
from app.services.memory_pipeline import SessionFactory

router = APIRouter(prefix="/knowledge", tags=["knowledge"])

RunnerDep = Annotated[TaskRunner, Depends(get_task_runner)]
SessionFactoryDep = Annotated[SessionFactory, Depends(get_session_factory)]


class FileTooLargeError(AudioTooLargeError):
    code = "file_too_large"
    message = "The file is too large."


def _schedule(
    document: KnowledgeDocument,
    runner: TaskRunner,
    session_factory: SessionFactory,
    embeddings: EmbeddingsDep,
    settings: SettingsDep,
) -> None:
    indexer = KnowledgeIndexer(session_factory, embeddings, settings)
    document_id = document.id
    runner.submit(f"kb-index:{document_id}", lambda: indexer.index(document_id))


def _response(document: KnowledgeDocument) -> KnowledgeDocumentResponse:
    return KnowledgeDocumentResponse.model_validate(document)


async def _create(
    service: KnowledgeService,
    store_id: str,
    *,
    title: str,
    text: str,
    source_type: KnowledgeSourceType,
    source_ref: str | None,
) -> KnowledgeDocument:
    return await service.create_document(
        store_id, title=title, text=text, source_type=source_type, source_ref=source_ref
    )


@router.get("/documents", response_model=list[KnowledgeDocumentResponse])
async def list_documents(
    store_id: StoreIdDep, service: KnowledgeServiceDep
) -> list[KnowledgeDocumentResponse]:
    return [_response(d) for d in await service.list_documents(store_id)]


@router.get("/documents/{document_id}", response_model=KnowledgeDocumentResponse)
async def get_document(
    document_id: uuid.UUID, store_id: StoreIdDep, service: KnowledgeServiceDep
) -> KnowledgeDocumentResponse:
    return _response(await service.get_document(store_id, document_id))


@router.post(
    "/documents/file",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def upload_file(
    store_id: StoreIdDep,
    service: KnowledgeServiceDep,
    runner: RunnerDep,
    session_factory: SessionFactoryDep,
    embeddings: EmbeddingsDep,
    settings: SettingsDep,
    file: Annotated[UploadFile, File(description="PDF, Markdown, text or HTML")],
    title: Annotated[str | None, Form(max_length=300)] = None,
) -> KnowledgeDocumentResponse:
    limit = settings.kb_max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise FileTooLargeError(details={"max_mb": settings.kb_max_upload_mb})
    filename = (file.filename or "document.txt")[:300]
    text = extract_file(filename, data)
    document = await _create(
        service,
        store_id,
        title=title or filename.rsplit(".", 1)[0],
        text=text,
        source_type=KnowledgeSourceType.FILE,
        source_ref=filename,
    )
    _schedule(document, runner, session_factory, embeddings, settings)
    return _response(document)


@router.post(
    "/documents/url",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def add_url(
    body: KnowledgeUrlRequest,
    store_id: StoreIdDep,
    service: KnowledgeServiceDep,
    runner: RunnerDep,
    session_factory: SessionFactoryDep,
    embeddings: EmbeddingsDep,
    settings: SettingsDep,
) -> KnowledgeDocumentResponse:
    final_url, body_text = await fetch_page(
        str(body.url), timeout_seconds=settings.kb_fetch_timeout_seconds
    )
    looks_html = "<html" in body_text[:2000].lower() or "<body" in body_text[:5000].lower()
    text = html_to_text(body_text) if looks_html else normalise(body_text)
    if not text:
        raise ValidationAppError("No readable text was found on that page.")
    title = body.title or (html_title(body_text) if looks_html else None) or final_url
    document = await _create(
        service,
        store_id,
        title=title,
        text=text,
        source_type=KnowledgeSourceType.URL,
        source_ref=final_url,
    )
    _schedule(document, runner, session_factory, embeddings, settings)
    return _response(document)


@router.post(
    "/documents/text",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def add_text(
    body: KnowledgeTextRequest,
    store_id: StoreIdDep,
    service: KnowledgeServiceDep,
    runner: RunnerDep,
    session_factory: SessionFactoryDep,
    embeddings: EmbeddingsDep,
    settings: SettingsDep,
) -> KnowledgeDocumentResponse:
    document = await _create(
        service,
        store_id,
        title=body.title,
        text=normalise(body.text),
        source_type=KnowledgeSourceType.TEXT,
        source_ref=None,
    )
    _schedule(document, runner, session_factory, embeddings, settings)
    return _response(document)


@router.post(
    "/documents/{document_id}/reindex",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def reindex_document(
    document_id: uuid.UUID,
    store_id: StoreIdDep,
    service: KnowledgeServiceDep,
    runner: RunnerDep,
    session_factory: SessionFactoryDep,
    embeddings: EmbeddingsDep,
    settings: SettingsDep,
) -> KnowledgeDocumentResponse:
    document = await service.mark_reindex(store_id, document_id)
    _schedule(document, runner, session_factory, embeddings, settings)
    return _response(document)


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: uuid.UUID, store_id: StoreIdDep, service: KnowledgeServiceDep
) -> None:
    await service.delete_document(store_id, document_id)


@router.post("/search", response_model=KnowledgeSearchResponse)
async def search(
    body: KnowledgeSearchRequest, store_id: StoreIdDep, service: KnowledgeServiceDep
) -> KnowledgeSearchResponse:
    """What the assistant would find for a question (the dashboard's test panel)."""
    hits = await service.search(store_id, body.query, limit=body.limit)
    return KnowledgeSearchResponse(
        results=[
            KnowledgeSearchHit(
                document_id=h.document_id,
                document_title=h.document_title,
                heading=h.heading,
                content=h.content,
                score=h.score,
                distance=h.distance,
                keyword_match=h.keyword_match,
            )
            for h in hits
        ]
    )


@router.delete("/store", status_code=status.HTTP_204_NO_CONTENT)
async def delete_store_documents(store_id: StoreIdDep, service: KnowledgeServiceDep) -> None:
    """Remove all of a store's documents (the store was deleted)."""
    await service.delete_store(store_id)
