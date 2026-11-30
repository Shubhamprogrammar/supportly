"""ORM models. Import every model module here so Alembic autogenerate sees it."""

from app.core.database import Base
from app.models.conversation import Conversation, Message
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.models.memory import Memory
from app.models.productivity import ToolExecution
from app.models.user import User, UserPreferences, UserProfile

__all__ = [
    "Base",
    "Conversation",
    "KnowledgeChunk",
    "KnowledgeDocument",
    "Memory",
    "Message",
    "ToolExecution",
    "User",
    "UserPreferences",
    "UserProfile",
]
