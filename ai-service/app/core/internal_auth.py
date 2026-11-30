"""Authenticating the Node backend, the only caller of this service.

Node sends a shared secret in ``X-Internal-Key`` and says who the request is for:

- ``X-Store-Id``: the store (always)
- ``X-Customer-Id``: the shopper, Node's own id (shopper-level routes)
- ``X-Customer-Verified``: ``true`` once Node has verified the shopper's identity
- ``X-Customer-Name``: optional display name, URL-encoded

These are plain functions (not FastAPI dependencies) so the WebSocket endpoint can
use them on its handshake headers too.
"""

import hmac
import re
from collections.abc import Mapping
from urllib.parse import unquote

from app.commerce.models import Principal
from app.core.config import Settings
from app.core.exceptions import AuthenticationError, ValidationAppError

_STORE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_CUSTOMER_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f<>]")


def verify_internal_key(headers: Mapping[str, str], settings: Settings) -> None:
    supplied = headers.get("x-internal-key", "")
    expected = settings.internal_service_key.get_secret_value()
    if not supplied or not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise AuthenticationError("Invalid or missing internal service key.")


def store_id_from_headers(headers: Mapping[str, str], settings: Settings) -> str:
    verify_internal_key(headers, settings)
    store_id = headers.get("x-store-id", "")
    if not _STORE_ID.fullmatch(store_id):
        raise ValidationAppError("X-Store-Id is missing or invalid.")
    return store_id


def principal_from_headers(headers: Mapping[str, str], settings: Settings) -> Principal:
    store_id = store_id_from_headers(headers, settings)
    customer_id = headers.get("x-customer-id", "")
    if not _CUSTOMER_ID.fullmatch(customer_id):
        raise ValidationAppError("X-Customer-Id is missing or invalid.")
    name = _CONTROL.sub(" ", unquote(headers.get("x-customer-name", ""))).strip()[:100]
    return Principal(
        store_id=store_id,
        customer_id=customer_id,
        verified=headers.get("x-customer-verified", "").lower() == "true",
        display_name=name or None,
    )
