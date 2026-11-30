from fastapi import APIRouter, Depends
from starlette.requests import HTTPConnection

from app.api.dependencies import SettingsDep
from app.api.routes import (
    assist,
    chat,
    conversations,
    health,
    knowledge,
    memories,
    tools,
    voice,
)
from app.api.websocket import voice as voice_ws
from app.core.internal_auth import verify_internal_key


def require_internal_key(conn: HTTPConnection, settings: SettingsDep) -> None:
    """Router-wide guard: nothing but the Node backend may call these routes."""
    verify_internal_key(conn.headers, settings)


api_router = APIRouter()
api_router.include_router(health.router)

_protected = APIRouter(dependencies=[Depends(require_internal_key)])
_protected.include_router(conversations.router)
_protected.include_router(chat.router)
_protected.include_router(voice.router)
_protected.include_router(memories.router)
_protected.include_router(tools.router)
_protected.include_router(knowledge.router)
_protected.include_router(assist.router)
api_router.include_router(_protected)
# The WebSocket checks the same key itself, on its handshake headers.
api_router.include_router(voice_ws.router)
