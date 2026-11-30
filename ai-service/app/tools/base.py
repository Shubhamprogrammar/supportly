"""Tool contract.

A tool declares a Pydantic ``Args`` model. That one model produces the strict JSON
schema the LLM sees *and* validates every call on the backend. The LLM's arguments
are never trusted, and tools can only reach the authenticated user's own data
through ``ToolContext``.

A tool's result goes to the model. It may also include a ``display`` key: a small,
safe card for the shopper's screen (an order's status, product suggestions). The
executor moves it out of the model's result and onto the activity sent to clients.
"""

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, ClassVar

from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.commerce.context import ShopperContext
from app.core.config import Settings
from app.models.user import User, UserProfile


class ToolArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


@dataclass(frozen=True, slots=True)
class ToolContext:
    user: User
    profile: UserProfile
    session: AsyncSession
    settings: Settings
    conversation_id: uuid.UUID | None
    user_message: str  # the user's current message, as they wrote or said it
    now: datetime  # aware UTC
    # Confirmations requested during this turn. They can't be approved in the same turn:
    # the user must see the question and answer it in a later message.
    created_confirmations: set[uuid.UUID] = field(default_factory=set)
    # Store, shopper and the store's API. None only in tests of store-independent tools.
    shopper: ShopperContext | None = None

    @property
    def timezone(self) -> str:
        return self.shopper.store.timezone if self.shopper else self.profile.timezone

    def require_shopper(self) -> ShopperContext:
        if self.shopper is None:
            raise ToolError("unavailable", "Store information isn't available right now.")
        return self.shopper

    async def rollback(self) -> None:
        """Discard a failed tool's partial work.

        A rollback expires every ORM object in the session, including the authenticated
        user and profile that the rest of the turn still needs, so reload them right away.
        (Without this, the next attribute access would attempt lazy IO and crash.)
        """
        await self.session.rollback()
        await self.session.refresh(self.user)
        await self.session.refresh(self.profile)


class ToolError(Exception):  # noqa: N818 (an expected outcome, not a bug)
    """A failure the model may relay to the user (message must be safe to show)."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class Tool[ArgsT: ToolArgs]:
    name: ClassVar[str]
    description: ClassVar[str]
    Args: ClassVar[type[ToolArgs]]
    # "never" | "always" | "conditional" (see needs_confirmation). Advertised by GET /tools.
    confirmation: ClassVar[str] = "never"

    def needs_confirmation(self, args: ArgsT) -> bool:
        return self.confirmation == "always"

    async def confirmation_summary(self, ctx: ToolContext, args: ArgsT) -> str:
        """Human-readable description of what the user is asked to approve.

        May raise ToolError, e.g. when the target doesn't exist (so nothing is proposed).
        """
        return f"Run {self.name}"

    async def run(self, ctx: ToolContext, args: ArgsT) -> dict[str, Any]:
        raise NotImplementedError
