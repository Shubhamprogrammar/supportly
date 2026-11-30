"""Customer-support tools: store documents, products, orders, returns and handover.

Store data lives in the Node backend; these tools call it through the
``CommerceClient`` and never see more than Node allows. In particular, order
details need a verified shopper: Node answers ``verification_required`` otherwise,
and the model is told to ask the shopper to verify in the chat.

Tools that change something (returns, cancellations) always need the shopper's
explicit confirmation first (see tools/confirmations.py).
"""

from typing import Annotated, Any, ClassVar, Literal

from pydantic import Field

from app.commerce.models import ACTION_CANCELLATIONS, ACTION_RETURNS, StoreConfig
from app.core.config import Settings
from app.memory.embeddings import EmbeddingProvider
from app.services.knowledge import KnowledgeService
from app.tools.base import Tool, ToolArgs, ToolContext, ToolError

OrderNumber = Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9#_-]+$")]
Reason = Annotated[str, Field(min_length=3, max_length=500)]

# Fields of an order the model needs to answer questions. Node may send more.
_ORDER_FIELDS = (
    "orderNumber",
    "status",
    "placedAt",
    "total",
    "currency",
    "items",
    "paymentStatus",
    "fulfillment",
    "shippingAddress",
    "canCancel",
    "returns",
)


def _order_number(value: str) -> str:
    return value.strip().lstrip("#")


def _order_for_model(order: dict[str, Any]) -> dict[str, Any]:
    return {k: order[k] for k in _ORDER_FIELDS if k in order}


class StoreTool[ArgsT: ToolArgs](Tool[ArgsT]):
    """A tool the store can switch off: shown to the model only when allowed."""

    requires_action: ClassVar[str | None] = None

    def available_for(self, store: StoreConfig) -> bool:
        return self.requires_action is None or store.allows(self.requires_action)


# --- knowledge base -----------------------------------------------------------------


class SearchKnowledgeBase(StoreTool["SearchKnowledgeBase.Args"]):
    name = "search_knowledge_base"
    description = (
        "Search the store's own documents: policies (returns, refunds, shipping, "
        "warranty, payment), FAQs, size guides and other store information. Use it for "
        "any question about how the store works before answering. Write the query in "
        "English, even if the shopper writes in Hindi or Hinglish."
    )

    class Args(ToolArgs):
        query: Annotated[str, Field(min_length=2, max_length=300)]

    def __init__(self, embeddings: EmbeddingProvider) -> None:
        self._embeddings = embeddings

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        service = KnowledgeService(ctx.session, self._embeddings, ctx.settings)
        hits = await service.search(shopper.principal.store_id, args.query)
        if not hits:
            return {
                "results": [],
                "note": (
                    "Nothing in the store's documents matches. Don't guess the answer. Say "
                    "you're not sure, and offer to connect the shopper with the team."
                ),
            }
        await service.record_usage({h.document_id for h in hits})
        return {
            "results": [
                {"source": h.document_title, "section": h.heading, "text": h.content} for h in hits
            ],
            "note": "Answer only from these results. Mention the source if it helps.",
            "display": {
                "type": "sources",
                "items": sorted({h.document_title for h in hits}),
            },
        }


# --- products -----------------------------------------------------------------------


class SearchProducts(StoreTool["SearchProducts.Args"]):
    name = "search_products"
    description = (
        "Search the store's product catalogue by what the shopper is looking for (name, "
        "type, use, colour, SKU). Returns current price and stock. Use it for any "
        "question about products, availability or recommendations."
    )

    class Args(ToolArgs):
        query: Annotated[str, Field(min_length=1, max_length=200)]
        max_price: Annotated[float, Field(ge=0)] | None = Field(
            description="Upper price limit if the shopper gave a budget, else null"
        )
        limit: Annotated[int, Field(ge=1, le=8)] = Field(description="How many results (1-8)")

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        items = await shopper.commerce.search_products(
            shopper.principal.store_id, args.query, limit=args.limit, max_price=args.max_price
        )
        if not items:
            return {"products": [], "note": "No matching products. Say so honestly."}
        return {
            "products": [
                {
                    k: item.get(k)
                    for k in (
                        "title",
                        "sku",
                        "price",
                        "currency",
                        "inStock",
                        "stock",
                        "description",
                        "url",
                        "category",
                    )
                    if item.get(k) is not None
                }
                for item in items
            ],
            "display": {
                "type": "products",
                "items": [
                    {
                        k: item.get(k)
                        for k in ("id", "title", "price", "currency", "inStock", "url", "imageUrl")
                    }
                    for item in items
                ],
            },
        }


# --- orders -------------------------------------------------------------------------

_VERIFY_HINT = (
    "If the result is verification_required, ask the shopper to verify their identity "
    "using the button in the chat (order number and email, then a one-time code)."
)


class ListMyOrders(StoreTool["ListMyOrders.Args"]):
    name = "list_my_orders"
    description = (
        "List the shopper's recent orders with their status. Use it when they ask about "
        "'my order' without giving an order number. " + _VERIFY_HINT
    )

    class Args(ToolArgs):
        limit: Annotated[int, Field(ge=1, le=10)] = Field(description="How many orders (1-10)")

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        orders = await shopper.commerce.list_orders(
            shopper.principal.store_id, shopper.principal.customer_id, limit=args.limit
        )
        if not orders:
            return {"orders": [], "note": "This shopper has no orders with the store."}
        return {
            "orders": [_order_for_model(o) for o in orders],
            "display": {"type": "orders", "items": orders},
        }


class GetOrderStatus(StoreTool["GetOrderStatus.Args"]):
    name = "get_order_status"
    description = (
        "Look up one of the shopper's orders by order number: status, items, payment, "
        "shipping and tracking. " + _VERIFY_HINT
    )

    class Args(ToolArgs):
        order_number: OrderNumber

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        order = await shopper.commerce.get_order(
            shopper.principal.store_id,
            shopper.principal.customer_id,
            _order_number(args.order_number),
        )
        return {"order": _order_for_model(order), "display": {"type": "order", "order": order}}


class CheckReturnEligibility(StoreTool["CheckReturnEligibility.Args"]):
    name = "check_return_eligibility"
    description = (
        "Check whether an order (or which of its items) can be returned under the "
        "store's rules, and until when. Use it before offering a return. " + _VERIFY_HINT
    )
    requires_action = ACTION_RETURNS

    class Args(ToolArgs):
        order_number: OrderNumber

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        return await shopper.commerce.return_eligibility(
            shopper.principal.store_id,
            shopper.principal.customer_id,
            _order_number(args.order_number),
        )


class StartReturn(StoreTool["StartReturn.Args"]):
    name = "start_return"
    description = (
        "Start a return request for an order, or for some of its items. Check "
        "eligibility first. Needs the shopper's confirmation."
    )
    confirmation = "always"
    requires_action = ACTION_RETURNS

    class Args(ToolArgs):
        order_number: OrderNumber
        reason: Reason
        item_skus: (
            Annotated[
                list[Annotated[str, Field(min_length=1, max_length=64)]], Field(max_length=50)
            ]
            | None
        ) = Field(description="SKUs of the items to return, or null for the whole order")

    async def confirmation_summary(self, ctx: ToolContext, args: Args) -> str:
        shopper = ctx.require_shopper()
        number = _order_number(args.order_number)
        eligibility = await shopper.commerce.return_eligibility(
            shopper.principal.store_id, shopper.principal.customer_id, number
        )
        if not eligibility.get("eligible"):
            raise ToolError(
                "not_eligible",
                str(eligibility.get("reason") or "This order can't be returned."),
            )
        items = f"items {', '.join(args.item_skus)}" if args.item_skus else "the whole order"
        return f"Start a return for {items} from order #{number}. Reason: {args.reason}"

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        result = await shopper.commerce.create_return(
            shopper.principal.store_id,
            shopper.principal.customer_id,
            _order_number(args.order_number),
            reason=args.reason,
            item_skus=args.item_skus,
            conversation_id=str(ctx.conversation_id) if ctx.conversation_id else None,
        )
        return {"return": result, "display": {"type": "return", "return": result}}


class CancelOrder(StoreTool["CancelOrder.Args"]):
    name = "cancel_order"
    description = (
        "Cancel an order that hasn't shipped yet. Needs the shopper's confirmation. "
        "If the order has already shipped, offer a return instead."
    )
    confirmation = "always"
    requires_action = ACTION_CANCELLATIONS

    class Args(ToolArgs):
        order_number: OrderNumber
        reason: Reason

    async def confirmation_summary(self, ctx: ToolContext, args: Args) -> str:
        shopper = ctx.require_shopper()
        number = _order_number(args.order_number)
        order = await shopper.commerce.get_order(
            shopper.principal.store_id, shopper.principal.customer_id, number
        )
        if not order.get("canCancel"):
            raise ToolError(
                "cannot_cancel",
                f"Order #{number} can't be cancelled now (status: {order.get('status')}).",
            )
        return f"Cancel order #{number}. Reason: {args.reason}"

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        order = await shopper.commerce.cancel_order(
            shopper.principal.store_id,
            shopper.principal.customer_id,
            _order_number(args.order_number),
            reason=args.reason,
            conversation_id=str(ctx.conversation_id) if ctx.conversation_id else None,
        )
        return {"order": _order_for_model(order), "display": {"type": "order", "order": order}}


# --- handover -----------------------------------------------------------------------


class HandoffToHuman(StoreTool["HandoffToHuman.Args"]):
    name = "handoff_to_human"
    description = (
        "Hand the conversation to a person on the support team. Use it when the shopper "
        "asks for a person, when you can't solve the problem with your tools and the "
        "store's documents, when they're upset after two attempts, or for anything that "
        "needs a human decision (exceptions to policy, damaged or missing items, "
        "complaints, payment problems). Tell the shopper a person will take over."
    )

    class Args(ToolArgs):
        reason: Reason
        priority: Literal["low", "normal", "high", "urgent"]

    def __init__(self, handoff_factory) -> None:  # (ctx) -> HandoffService
        self._handoff_factory = handoff_factory

    def available_for(self, store: StoreConfig) -> bool:
        return store.handoff_enabled

    async def run(self, ctx: ToolContext, args: Args) -> dict[str, Any]:
        shopper = ctx.require_shopper()
        if ctx.conversation_id is None:
            raise ToolError("no_conversation", "There's no conversation to hand over yet.")
        ticket = await self._handoff_factory(ctx).hand_off(
            ctx.user,
            shopper.principal,
            ctx.conversation_id,
            reason=args.reason,
            priority=args.priority,
            requested_by="assistant",
            pending_message=ctx.user_message,
        )
        hours = shopper.store.business_hours
        return {
            "handed_off": True,
            "ticket_number": ticket.get("ticketNumber"),
            "note": (
                "Tell the shopper, briefly, that a member of the team will take over this "
                "chat"
                + (f" (support hours: {hours})" if hours else "")
                + ". Don't promise a specific time or outcome."
            ),
            "display": {"type": "handoff", "ticketNumber": ticket.get("ticketNumber")},
        }


def store_tools(embeddings: EmbeddingProvider, handoff_factory, settings: Settings) -> list[Tool]:
    del settings  # reserved for per-deployment switches
    return [
        SearchKnowledgeBase(embeddings),
        SearchProducts(),
        ListMyOrders(),
        GetOrderStatus(),
        CheckReturnEligibility(),
        StartReturn(),
        CancelOrder(),
        HandoffToHuman(handoff_factory),
    ]
