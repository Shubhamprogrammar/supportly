"""Domain enums shared by ORM models and API schemas."""

from enum import StrEnum


class Language(StrEnum):
    AUTO = "auto"  # follow whatever language the user speaks
    ENGLISH = "en"
    HINDI = "hi"
    HINGLISH = "hinglish"


class PersonalityStyle(StrEnum):
    """Support-agent tone presets; each store picks one (see app/ai/personality.py)."""

    FRIENDLY = "friendly"
    PROFESSIONAL = "professional"
    CONCISE = "concise"


class ConversationStatus(StrEnum):
    ACTIVE = "active"
    ARCHIVED = "archived"


class MessageRole(StrEnum):
    USER = "user"
    ASSISTANT = "assistant"


class MessageType(StrEnum):
    TEXT = "text"
    VOICE = "voice"  # transcribed from / synthesised to audio (Phase 4)


class MemoryCategory(StrEnum):
    PREFERENCE = "preference"  # sizes, brands, delivery or contact preferences
    PERSONAL = "personal"  # facts the shopper shared about themselves
    ISSUE = "issue"  # problems they had: damaged parcel, late delivery, wrong item
    PURCHASE = "purchase"  # what they bought or are interested in
    DECISION = "decision"  # outcomes: refund agreed, replacement sent
    CONVERSATION_SUMMARY = "conversation_summary"
    OTHER = "other"


class MemorySource(StrEnum):
    USER = "user"  # created/edited by the user via the API
    CONVERSATION = "conversation"  # extracted from a conversation
    SUMMARY = "summary"  # a conversation summary


class ToolExecutionStatus(StrEnum):
    SUCCEEDED = "succeeded"
    FAILED = "failed"  # the tool ran (or tried to) and reported an error
    INVALID = "invalid"  # rejected by backend validation before running
    AWAITING_CONFIRMATION = "awaiting_confirmation"
    CANCELLED = "cancelled"  # the user declined
    EXPIRED = "expired"  # confirmation not given in time


class KnowledgeSourceType(StrEnum):
    FILE = "file"
    URL = "url"
    TEXT = "text"


class KnowledgeStatus(StrEnum):
    PROCESSING = "processing"
    READY = "ready"
    FAILED = "failed"
