"""Fetching a public web page for the knowledge base, safely.

A store admin can submit any URL, so this must not become a way to reach internal
services (the Node backend's internal API, cloud metadata endpoints, databases).
Only http(s) is allowed, every host is resolved and rejected if any address is
private, loopback, link-local or otherwise non-public, and redirects are followed
by hand so each hop is checked the same way.
"""

import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlparse

import httpx

from app.core.exceptions import ValidationAppError

MAX_REDIRECTS = 4
MAX_PAGE_BYTES = 5 * 1024 * 1024
_ALLOWED_TYPES = ("text/html", "text/plain", "text/markdown", "application/xhtml+xml")


async def _check_public(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValidationAppError("Only public http(s) links can be added.")
    if parsed.username or parsed.password:
        raise ValidationAppError("Links with embedded credentials aren't allowed.")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(
            parsed.hostname, port, type=socket.SOCK_STREAM
        )
    except socket.gaierror as exc:
        raise ValidationAppError("That website couldn't be found.") from exc
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if not address.is_global or address.is_multicast:
            raise ValidationAppError("That link points to a private network address.")


async def fetch_page(url: str, *, timeout_seconds: float) -> tuple[str, str]:
    """(final_url, body text). Raises ValidationAppError for anything unsafe or unusable.

    Note: DNS is resolved once for the check and again by httpx, so a hostile DNS
    server could in theory answer differently the second time (DNS rebinding). Run
    the service with egress rules that block private ranges for full protection.
    """
    async with httpx.AsyncClient(timeout=timeout_seconds, follow_redirects=False) as client:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            await _check_public(current)
            try:
                async with client.stream(
                    "GET", current, headers={"User-Agent": "SupportAssistantKnowledgeBot/1.0"}
                ) as response:
                    if response.is_redirect:
                        location = response.headers.get("location")
                        if not location:
                            raise ValidationAppError("The page redirected without a location.")
                        current = urljoin(current, location)
                        continue
                    if response.status_code >= 400:
                        raise ValidationAppError(
                            f"The page returned an error (HTTP {response.status_code})."
                        )
                    content_type = response.headers.get("content-type", "").lower()
                    if content_type and not content_type.startswith(_ALLOWED_TYPES):
                        raise ValidationAppError("That link isn't a web page or text document.")
                    body = bytearray()
                    async for part in response.aiter_bytes():
                        body.extend(part)
                        if len(body) > MAX_PAGE_BYTES:
                            raise ValidationAppError("That page is too large.")
                    encoding = response.encoding or "utf-8"
                    return current, body.decode(encoding, errors="replace")
            except httpx.HTTPError as exc:
                raise ValidationAppError("The page couldn't be downloaded.") from exc
        raise ValidationAppError("Too many redirects.")
