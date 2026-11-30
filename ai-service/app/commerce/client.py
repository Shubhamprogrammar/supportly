"""Client for the Node backend's internal API (store data lives there, not here).

Every call carries the shared ``COMMERCE_API_KEY`` and is scoped to one store and,
for order data, one customer. Node decides what that customer may see (for
example, nothing about orders until they're verified); this client only reports
its answer back as a ``CommerceError`` the tools can explain to the shopper.
"""

import logging
import time
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from app.commerce.models import StoreConfig
from app.core.config import Settings
from app.core.exceptions import NotFoundError, ServiceUnavailableError

logger = logging.getLogger(__name__)


class CommerceError(Exception):
    """Node refused or couldn't do something (not found, needs verification, not allowed)."""

    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


class CommerceClient(Protocol):
    async def store_config(self, store_id: str) -> StoreConfig: ...

    async def search_products(
        self, store_id: str, query: str, *, limit: int = 5, max_price: float | None = None
    ) -> list[dict[str, Any]]: ...

    async def list_orders(
        self, store_id: str, customer_id: str, *, limit: int = 5
    ) -> list[dict[str, Any]]: ...

    async def get_order(
        self, store_id: str, customer_id: str, order_number: str
    ) -> dict[str, Any]: ...

    async def return_eligibility(
        self, store_id: str, customer_id: str, order_number: str
    ) -> dict[str, Any]: ...

    async def create_return(
        self,
        store_id: str,
        customer_id: str,
        order_number: str,
        *,
        reason: str,
        item_skus: list[str] | None,
        conversation_id: str | None,
    ) -> dict[str, Any]: ...

    async def cancel_order(
        self,
        store_id: str,
        customer_id: str,
        order_number: str,
        *,
        reason: str,
        conversation_id: str | None,
    ) -> dict[str, Any]: ...

    async def create_handoff(self, store_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...


def _seg(value: str) -> str:
    return quote(str(value), safe="")


class HttpCommerceClient:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self._settings = settings
        key = settings.commerce_api_key.get_secret_value() if settings.commerce_api_key else ""
        self._http = client or httpx.AsyncClient(
            base_url=settings.commerce_api_url.rstrip("/"),
            timeout=settings.commerce_timeout_seconds,
            headers={"X-Internal-Key": key, "Accept": "application/json"},
        )
        self._config_cache: dict[str, tuple[float, StoreConfig]] = {}

    async def close(self) -> None:
        await self._http.aclose()

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            response = await self._http.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            logger.warning(
                "commerce API unreachable",
                extra={"fields": {"path": path, "error": type(exc).__name__}},
            )
            raise ServiceUnavailableError(
                "The store's systems can't be reached right now."
            ) from exc
        if response.status_code >= 400:
            try:
                body = response.json()
            except ValueError:
                body = {}
            error = body.get("error", body) if isinstance(body, dict) else {}
            code = str(
                error.get("code") or ("not_found" if response.status_code == 404 else "error")
            )
            message = str(error.get("message") or "The request couldn't be completed.")
            if response.status_code >= 500:
                logger.warning(
                    "commerce API error",
                    extra={"fields": {"path": path, "status": response.status_code}},
                )
                raise ServiceUnavailableError("The store's systems can't be reached right now.")
            raise CommerceError(code, message[:300], response.status_code)
        return response.json() if response.content else {}

    async def store_config(self, store_id: str) -> StoreConfig:
        now = time.monotonic()
        cached = self._config_cache.get(store_id)
        if cached and now - cached[0] < self._settings.store_config_cache_seconds:
            return cached[1]
        try:
            data = await self._request("GET", f"/stores/{_seg(store_id)}/ai-config")
        except CommerceError as exc:
            raise NotFoundError("Store not found.") from exc
        config = StoreConfig.from_api(data)
        self._config_cache[store_id] = (now, config)
        return config

    async def search_products(
        self, store_id: str, query: str, *, limit: int = 5, max_price: float | None = None
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"q": query, "limit": limit}
        if max_price is not None:
            params["maxPrice"] = max_price
        data = await self._request(
            "GET", f"/stores/{_seg(store_id)}/products/search", params=params
        )
        return list(data.get("items", []))

    def _customer(self, store_id: str, customer_id: str) -> str:
        return f"/stores/{_seg(store_id)}/customers/{_seg(customer_id)}"

    async def list_orders(
        self, store_id: str, customer_id: str, *, limit: int = 5
    ) -> list[dict[str, Any]]:
        data = await self._request(
            "GET", f"{self._customer(store_id, customer_id)}/orders", params={"limit": limit}
        )
        return list(data.get("items", []))

    async def get_order(self, store_id: str, customer_id: str, order_number: str) -> dict[str, Any]:
        return await self._request(
            "GET", f"{self._customer(store_id, customer_id)}/orders/{_seg(order_number)}"
        )

    async def return_eligibility(
        self, store_id: str, customer_id: str, order_number: str
    ) -> dict[str, Any]:
        order = f"{self._customer(store_id, customer_id)}/orders/{_seg(order_number)}"
        return await self._request("GET", f"{order}/return-eligibility")

    async def create_return(
        self,
        store_id: str,
        customer_id: str,
        order_number: str,
        *,
        reason: str,
        item_skus: list[str] | None,
        conversation_id: str | None,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"{self._customer(store_id, customer_id)}/orders/{_seg(order_number)}/returns",
            json={"reason": reason, "itemSkus": item_skus, "conversationId": conversation_id},
        )

    async def cancel_order(
        self,
        store_id: str,
        customer_id: str,
        order_number: str,
        *,
        reason: str,
        conversation_id: str | None,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"{self._customer(store_id, customer_id)}/orders/{_seg(order_number)}/cancel",
            json={"reason": reason, "conversationId": conversation_id},
        )

    async def create_handoff(self, store_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._request("POST", f"/stores/{_seg(store_id)}/handoffs", json=payload)
