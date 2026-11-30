"""WebSocket endpoint for real-time voice: /api/v1/ws/voice/{conversation_id | "new"}.

Thin transport layer: accept → per-IP connect limit → authenticate the Node backend
(X-Internal-Key plus store and shopper headers on the handshake) → per-shopper session
cap → pump frames into ``VoiceSession``. Browsers never connect here directly: Node
proxies the widget's socket. The protocol is documented in docs/websocket-protocol.md.

Frame sizes are bounded twice: uvicorn's ``--ws-max-size`` (scripts/start.sh) rejects
oversized frames before they're buffered, and the checks here cover other servers.
"""

import asyncio
import contextlib
import json
import logging
import time
import uuid
from typing import Any

from fastapi import APIRouter, WebSocket
from pydantic import ValidationError
from starlette.websockets import WebSocketDisconnect, WebSocketState

from app.api.dependencies import RealtimeDepsDep, client_ip
from app.commerce.context import ShopperContext
from app.core.exceptions import AppError, AuthenticationError
from app.core.internal_auth import principal_from_headers
from app.core.rate_limit import RateLimiter
from app.repositories.users import UserRepository
from app.schemas.realtime import AuthRefresh, CloseCode, SessionStart, client_message_adapter
from app.services.voice_session import (
    SLOT_RENEW_SECONDS,
    RealtimeDeps,
    Sender,
    SessionSlots,
    VoiceSession,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["websocket"])


async def _fail(websocket: WebSocket, code: int, error: str, message: str) -> None:
    if websocket.client_state is WebSocketState.CONNECTED:
        with contextlib.suppress(Exception):  # client already gone
            await websocket.send_json(
                {"type": "error", "code": error, "message": message, "fatal": True}
            )
            await websocket.close(code=code, reason=error)


async def _receive(websocket: WebSocket, wait_seconds: float) -> dict[str, Any]:
    return await asyncio.wait_for(websocket.receive(), timeout=wait_seconds)


async def _connect_allowed(websocket: WebSocket, deps: RealtimeDeps) -> bool:
    if not deps.settings.rate_limit_enabled:
        return True
    result = await RateLimiter(deps.redis.client).hit(
        f"ws:connect:{client_ip(websocket)}",
        limit=deps.settings.ws_connect_rate_limit_per_minute,
        window_seconds=60,
    )
    return result.allowed


def _error(code: str, message: str) -> dict[str, Any]:
    return {"type": "error", "code": code, "message": message, "fatal": False}


async def _authenticate(
    websocket: WebSocket, deps: RealtimeDeps
) -> tuple[uuid.UUID, ShopperContext]:
    """Check the handshake headers Node sent, and load (or create) the shopper."""
    principal = principal_from_headers(websocket.headers, deps.settings)
    store = await deps.commerce.store_config(principal.store_id)
    async with deps.session_factory() as session:
        user = await UserRepository(session).get_or_create_for_principal(principal)
        await session.commit()
        user_id = user.id
    return user_id, ShopperContext(principal=principal, store=store, commerce=deps.commerce)


@router.websocket("/ws/voice/{conversation_ref}")
async def voice_socket(websocket: WebSocket, conversation_ref: str, deps: RealtimeDepsDep) -> None:
    settings = deps.settings
    await websocket.accept()
    opened = time.perf_counter()
    if not await _connect_allowed(websocket, deps):
        await _fail(
            websocket, CloseCode.TOO_MANY_SESSIONS, "rate_limited", "Too many connection attempts."
        )
        return
    try:
        user_id, shopper = await _authenticate(websocket, deps)
    except AuthenticationError:
        await _fail(websocket, CloseCode.UNAUTHORIZED, "unauthenticated", "Authentication failed.")
        return
    except AppError as exc:
        await _fail(websocket, CloseCode.UNAUTHORIZED, exc.code, exc.message)
        return

    if conversation_ref == "new":
        conversation_id = None
    else:
        try:
            conversation_id = uuid.UUID(conversation_ref)
        except ValueError:
            await _fail(websocket, CloseCode.NOT_FOUND, "not_found", "Conversation not found.")
            return

    # 1. The first message must be session.start.
    try:
        first = await _receive(websocket, settings.ws_auth_timeout_seconds)
    except TimeoutError:
        await _fail(websocket, CloseCode.AUTH_TIMEOUT, "auth_timeout", "Send session.start first.")
        return
    if first.get("type") == "websocket.disconnect":
        return
    try:
        text = first.get("text") or ""
        if len(text) > 16 * 1024:  # session.start is tiny; don't parse a huge pre-auth frame
            raise ValueError("session.start too large")
        config = SessionStart.model_validate_json(text)
    except (ValidationError, ValueError):
        await _fail(
            websocket,
            CloseCode.PROTOCOL_ERROR,
            "protocol_error",
            "The first message must be a valid session.start.",
        )
        return

    # 2. Per-shopper concurrent session cap.
    slots = SessionSlots(deps.redis, settings.ws_max_sessions_per_user)
    slot_id = uuid.uuid4().hex
    if not await slots.acquire(user_id, slot_id):
        await _fail(
            websocket,
            CloseCode.TOO_MANY_SESSIONS,
            "too_many_sessions",
            "Too many open voice sessions.",
        )
        return

    sender = Sender(websocket.send_json, websocket.send_bytes)
    session = VoiceSession(sender, deps, user_id, conversation_id, config, shopper)
    deadline = opened + settings.ws_max_session_minutes * 60
    close_code, reason = CloseCode.NORMAL, "session_end"
    logger.info("voice session opened", extra={"fields": {"session_id": session.id}})
    try:
        if not await session.start():
            close_code, reason = CloseCode.NOT_FOUND, "not_found"
            return
        last_frame = last_renewal = time.monotonic()
        while True:
            if time.monotonic() - last_renewal >= SLOT_RENEW_SECONDS:
                await slots.renew(user_id, slot_id)  # keep our lease on the session slot
                last_renewal = time.monotonic()
            remaining = deadline - time.perf_counter()
            if remaining <= 0:
                close_code, reason = CloseCode.NORMAL, "max_duration"
                break
            idle_left = settings.ws_idle_timeout_seconds - (time.monotonic() - last_frame)
            if idle_left <= 0:
                close_code, reason = CloseCode.NORMAL, "idle_timeout"
                break
            wait = min(idle_left, remaining, SLOT_RENEW_SECONDS)
            try:
                frame = await _receive(websocket, max(wait, 0.01))
            except TimeoutError:
                continue  # re-check idle time and the session deadline above
            last_frame = time.monotonic()
            if frame.get("type") == "websocket.disconnect":
                reason = "client_disconnected"
                break
            if frame.get("bytes") is not None:
                await session.on_audio(frame["bytes"])
                continue
            text = frame.get("text") or ""
            if len(text) > settings.ws_max_frame_bytes:
                await sender.json(_error("frame_too_large", "Message too large."))
                continue
            try:
                message = client_message_adapter.validate_python(json.loads(text))
            except (ValueError, ValidationError):
                await sender.json(_error("invalid_message", "Unrecognised or invalid message."))
                continue
            if isinstance(message, AuthRefresh):  # tokens are Node's job; nothing to refresh
                await sender.json({"type": "auth.refreshed", "expires_at": None})
                continue
            if not await session.on_message(message):
                break
    except WebSocketDisconnect:
        reason = "client_disconnected"
    except Exception:
        logger.exception("voice session crashed")
        close_code, reason = CloseCode.INTERNAL_ERROR, "internal_error"
    finally:
        await session.shutdown()
        await slots.release(user_id, slot_id)
        logger.info(
            "voice session closed",
            extra={
                "fields": {
                    "session_id": session.id,
                    "reason": reason,
                    "turns": session.turns,
                    "interruptions": session.interruptions,
                    "duration_s": round(time.perf_counter() - opened, 1),
                }
            },
        )
        if websocket.client_state is WebSocketState.CONNECTED:
            with contextlib.suppress(Exception):  # client already gone
                await websocket.send_json({"type": "session.closed", "reason": reason})
                await websocket.close(code=close_code, reason=reason)
