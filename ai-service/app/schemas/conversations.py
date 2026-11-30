import uuid
from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.models.enums import ConversationStatus, MessageRole, MessageType
from app.schemas.common import ORMResponse, StrictRequest

Title = Annotated[str, StringConstraints(min_length=1, max_length=200)]


class ConversationCreateRequest(StrictRequest):
    title: Title | None = None


class ConversationUpdateRequest(StrictRequest):
    title: Title | None = None  # explicit null clears the title
    status: ConversationStatus | None = None

    @model_validator(mode="after")
    def _status_not_null(self) -> Self:
        if "status" in self.model_fields_set and self.status is None:
            raise ValueError("status cannot be null")
        return self


class ConversationResponse(ORMResponse):
    id: uuid.UUID
    title: str | None
    summary: str | None
    status: ConversationStatus
    created_at: datetime
    updated_at: datetime


class MessageResponse(ORMResponse):
    id: uuid.UUID
    conversation_id: uuid.UUID
    role: MessageRole
    content: str
    message_type: MessageType
    created_at: datetime
    # Model, token usage and tools for assistant messages; "author" for appended ones.
    metadata: dict[str, Any] = Field(default_factory=dict, validation_alias="message_metadata")


class AppendedMessage(StrictRequest):
    """A message that happened outside the AI (e.g. while a support agent had the chat)."""

    role: MessageRole
    author: Literal["customer", "agent", "system"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=8000)]


class AppendMessagesRequest(StrictRequest):
    messages: Annotated[list[AppendedMessage], Field(min_length=1, max_length=200)]


class ConversationPage(BaseModel):
    items: list[ConversationResponse]
    limit: int
    offset: int
    has_more: bool


class MessagePage(BaseModel):
    items: list[MessageResponse]
    limit: int
    offset: int
    has_more: bool
