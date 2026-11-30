from dataclasses import dataclass

from app.commerce.client import CommerceClient
from app.commerce.models import Principal, StoreConfig


@dataclass(frozen=True, slots=True)
class ShopperContext:
    """Everything a turn needs about who it's for and which store it's in."""

    principal: Principal
    store: StoreConfig
    commerce: CommerceClient
