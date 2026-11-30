"""A store's knowledge base: uploaded documents, split into searchable chunks.

Each chunk carries an embedding (meaning-based search) and a generated tsvector
(keyword search); retrieval combines both. Rows are always filtered by store_id.

Search is exact within one store's chunks (via the store_id index). That stays fast
for thousands of chunks per store; an HNSW index can be added later, but HNSW with
a store filter is approximate and can under-return.
"""

import uuid

from pgvector.sqlalchemy import Vector
from sqlalchemy import Computed, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import TSVECTOR, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.enums import KnowledgeSourceType, KnowledgeStatus
from app.models.memory import EMBEDDING_DIMENSIONS
from app.models.mixins import CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class KnowledgeDocument(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "kb_documents"
    __table_args__ = (Index("ix_kb_documents_store_id_created_at", "store_id", "created_at"),)

    store_id: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    source_type: Mapped[KnowledgeSourceType] = mapped_column(
        str_enum(KnowledgeSourceType), nullable=False
    )
    # File name or URL the text came from.
    source_ref: Mapped[str | None] = mapped_column(String(2000))
    status: Mapped[KnowledgeStatus] = mapped_column(
        str_enum(KnowledgeStatus), default=KnowledgeStatus.PROCESSING, nullable=False
    )
    error: Mapped[str | None] = mapped_column(Text)
    # Extracted text, kept so a document can be re-indexed (e.g. after changing chunk
    # settings) without uploading it again. Deferred: lists never load it.
    content: Mapped[str] = mapped_column(Text, nullable=False, deferred=True)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    # How many times answers have used this document (shows which documents matter).
    times_used: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)


class KnowledgeChunk(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    __tablename__ = "kb_chunks"
    __table_args__ = (
        Index("ix_kb_chunks_store_id", "store_id"),
        Index("ix_kb_chunks_document_id_position", "document_id", "position"),
        Index("ix_kb_chunks_search", "search_vector", postgresql_using="gin"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("kb_documents.id", ondelete="CASCADE"), nullable=False
    )
    store_id: Mapped[str] = mapped_column(String(64), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    # Heading trail the chunk sits under, e.g. "Returns > Electronics".
    heading: Mapped[str | None] = mapped_column(String(500))
    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False)
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBEDDING_DIMENSIONS), nullable=False)
    search_vector: Mapped[str] = mapped_column(
        TSVECTOR,
        Computed("to_tsvector('english', coalesce(heading, '') || ' ' || content)", persisted=True),
    )
