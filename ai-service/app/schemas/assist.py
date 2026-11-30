import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from app.schemas.common import StrictRequest


class HandoffRequest(StrictRequest):
    conversation_id: uuid.UUID
    reason: Annotated[str, StringConstraints(min_length=1, max_length=500)]
    priority: Literal["low", "normal", "high", "urgent"] = "normal"
    requested_by: Literal["customer", "rule"] = "customer"


class HandoffSummary(BaseModel):
    issue: str
    attempted: str
    order_numbers: list[str]
    sentiment: str
    next_step: str
    language: str


class SummaryRequest(StrictRequest):
    conversation_id: uuid.UUID
    reason: Annotated[str, StringConstraints(min_length=1, max_length=500)] = "Support request"


class SuggestReplyRequest(StrictRequest):
    conversation_id: uuid.UUID
    note: Annotated[str, StringConstraints(max_length=500)] | None = None


class SuggestReplyResponse(BaseModel):
    reply: str
