"""Support-team helpers: handover summaries, opening a handover, and draft replies.

Called by the Node backend for a specific shopper's conversation (shopper headers).
"""

from typing import Any

from fastapi import APIRouter, Depends

from app.api.dependencies import (
    CurrentUserDep,
    HandoffServiceDep,
    PrincipalDep,
    StoreConfigDep,
    user_rate_limit,
)
from app.schemas.assist import (
    HandoffRequest,
    HandoffSummary,
    SuggestReplyRequest,
    SuggestReplyResponse,
    SummaryRequest,
)

router = APIRouter(prefix="/assist", tags=["assist"])


@router.post("/handoff", dependencies=[Depends(user_rate_limit("handoff"))])
async def handoff(
    body: HandoffRequest,
    user: CurrentUserDep,
    principal: PrincipalDep,
    service: HandoffServiceDep,
) -> dict[str, Any]:
    """The shopper pressed "Talk to a person" (or a rule fired): summarise the chat and
    ask Node to open a ticket. Returns Node's ticket answer."""
    return await service.hand_off(
        user,
        principal,
        body.conversation_id,
        reason=body.reason,
        priority=body.priority,
        requested_by=body.requested_by,
    )


@router.post("/summary", response_model=HandoffSummary)
async def summary(
    body: SummaryRequest, user: CurrentUserDep, service: HandoffServiceDep
) -> HandoffSummary:
    """Fresh handover notes for a conversation (e.g. the agent clicked "Refresh summary")."""
    return HandoffSummary(**await service.summarize(user, body.conversation_id, reason=body.reason))


@router.post(
    "/suggest-reply",
    response_model=SuggestReplyResponse,
    dependencies=[Depends(user_rate_limit("suggest"))],
)
async def suggest_reply(
    body: SuggestReplyRequest,
    user: CurrentUserDep,
    store: StoreConfigDep,
    service: HandoffServiceDep,
) -> SuggestReplyResponse:
    """A draft reply for the support agent to edit and send."""
    reply = await service.suggest_reply(user, store, body.conversation_id, note=body.note)
    return SuggestReplyResponse(reply=reply)
