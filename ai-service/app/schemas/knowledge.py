import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, HttpUrl, StringConstraints

from app.models.enums import KnowledgeSourceType, KnowledgeStatus
from app.schemas.common import ORMResponse, StrictRequest

Title = Annotated[str, StringConstraints(min_length=1, max_length=300)]


class KnowledgeTextRequest(StrictRequest):
    title: Title
    text: Annotated[str, StringConstraints(min_length=1, max_length=400_000)]


class KnowledgeUrlRequest(StrictRequest):
    url: HttpUrl
    title: Title | None = None


class KnowledgeDocumentResponse(ORMResponse):
    id: uuid.UUID
    title: str
    source_type: KnowledgeSourceType
    source_ref: str | None
    status: KnowledgeStatus
    error: str | None
    chunk_count: int
    char_count: int
    times_used: int
    created_at: datetime
    updated_at: datetime


class KnowledgeSearchRequest(StrictRequest):
    query: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    limit: Annotated[int, Field(ge=1, le=20)] = 5


class KnowledgeSearchHit(BaseModel):
    document_id: uuid.UUID
    document_title: str
    heading: str | None
    content: str
    score: float
    distance: float | None
    keyword_match: bool


class KnowledgeSearchResponse(BaseModel):
    results: list[KnowledgeSearchHit]
