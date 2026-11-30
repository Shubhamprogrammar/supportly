"""The default tool set, filtered by configuration (and per store, see ToolRegistry)."""

from app.ai.llm import LLMProvider
from app.core.config import Settings
from app.memory.embeddings import EmbeddingProvider
from app.tools.base import ToolContext
from app.tools.confirmations import ConfirmationService, ConfirmPendingAction
from app.tools.memories import DeleteMemory, FindMemories
from app.tools.registry import ToolRegistry
from app.tools.store import store_tools
from app.tools.web_search import SearchWeb, WebSearchProvider


def build_registry(
    settings: Settings,
    embeddings: EmbeddingProvider,
    web_search: WebSearchProvider | None,
    llm: LLMProvider | None = None,
) -> ToolRegistry:
    registry = ToolRegistry()
    if not settings.tools_enabled:
        return registry

    def handoff_factory(ctx: ToolContext):
        from app.services.handoff import HandoffService  # avoid an import cycle

        if llm is None:
            raise RuntimeError("handoff tool needs an LLM provider")
        return HandoffService(ctx.session, llm, ctx.require_shopper().commerce, settings)

    tools = [
        *store_tools(embeddings, handoff_factory, settings),
        FindMemories(embeddings),
        DeleteMemory(embeddings),
    ]
    if web_search is not None:
        tools.append(SearchWeb(web_search))
    for tool in tools:
        if tool.name not in settings.tools_disabled:
            registry.register(tool)
    if any(t.confirmation != "never" for t in registry.tools()):
        registry.register(
            ConfirmPendingAction(lambda session: ConfirmationService(session, registry, settings))
        )
    return registry
