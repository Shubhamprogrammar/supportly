"""Who a request is for, and how the store has configured its assistant.

Both come from the Node backend: the principal in request headers, the store
configuration from Node's internal API (cached briefly).
"""

from dataclasses import dataclass, field
from typing import Any

from app.models.enums import PersonalityStyle

# Actions a store can switch on or off for its assistant (dashboard → AI settings).
ACTION_RETURNS = "returns"
ACTION_CANCELLATIONS = "cancellations"


@dataclass(frozen=True, slots=True)
class Principal:
    """The shopper a request is for. ``customer_id`` is the Node backend's id."""

    store_id: str
    customer_id: str
    # Whether Node has verified the shopper's identity (OTP or the store's signed token).
    # Only a hint for the assistant: Node enforces it on every order lookup.
    verified: bool = False
    display_name: str | None = None


@dataclass(frozen=True, slots=True)
class StoreConfig:
    store_id: str
    store_name: str
    assistant_name: str = "Assistant"
    tone: PersonalityStyle = PersonalityStyle.FRIENDLY
    website_url: str | None = None
    support_email: str | None = None
    currency: str = "INR"
    timezone: str = "Asia/Kolkata"
    # Written by the store admin. Trusted for tone and policy, but placed in a fenced
    # block and never allowed to override the safety and honesty rules.
    custom_instructions: str = ""
    banned_topics: tuple[str, ...] = ()
    allowed_actions: frozenset[str] = field(default_factory=frozenset)
    handoff_enabled: bool = True
    business_hours: str | None = None
    # Remember shoppers' past issues and preferences between conversations.
    memory_enabled: bool = True

    @classmethod
    def from_api(cls, data: dict[str, Any]) -> "StoreConfig":
        try:
            tone = PersonalityStyle(data.get("tone") or PersonalityStyle.FRIENDLY)
        except ValueError:
            tone = PersonalityStyle.FRIENDLY
        return cls(
            store_id=str(data["storeId"]),
            store_name=str(data.get("storeName") or "the store")[:120],
            assistant_name=str(data.get("assistantName") or "Assistant")[:40],
            tone=tone,
            website_url=data.get("websiteUrl") or None,
            support_email=data.get("supportEmail") or None,
            currency=str(data.get("currency") or "INR")[:8],
            timezone=str(data.get("timezone") or "Asia/Kolkata")[:64],
            custom_instructions=str(data.get("customInstructions") or "")[:4000],
            banned_topics=tuple(str(t)[:200] for t in data.get("bannedTopics") or ())[:30],
            allowed_actions=frozenset(str(a) for a in data.get("allowedActions") or ()),
            handoff_enabled=bool(data.get("handoffEnabled", True)),
            business_hours=data.get("businessHours") or None,
            memory_enabled=bool(data.get("memoryEnabled", True)),
        )

    def allows(self, action: str) -> bool:
        return action in self.allowed_actions
