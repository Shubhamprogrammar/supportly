import uuid
from dataclasses import dataclass, replace

import pytest

from app.ai.agent import AgentReply, CompanionAgent, ToolFinished, ToolStarted
from app.ai.llm import TextDelta, ToolCall, ToolResultItem
from app.core.exceptions import AIUnavailableError
from tests.conftest import make_settings
from tests.fakes import FakeLLM, tool_results
from tests.unit.test_agent import _turn


@dataclass
class _Outcome:
    result: ToolResultItem
    activity: str


class FakeRunner:
    def __init__(self) -> None:
        self.calls: list[ToolCall] = []

    async def run(self, call: ToolCall) -> _Outcome:
        self.calls.append(call)
        return _Outcome(ToolResultItem(call.call_id, '{"status": "succeeded"}'), f"did:{call.name}")


def _prepared(agent: CompanionAgent):
    from app.ai.llm import ToolSpec

    spec = ToolSpec(
        "get_order_status",
        "x",
        {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
    )
    return agent.prepare(replace(_turn(uuid.uuid4()), tools=[spec]))


async def test_tool_round_then_text_reply() -> None:
    llm = FakeLLM([[("get_order_status", {"order_number": "1042"})], "It has shipped!"])
    agent, runner = CompanionAgent(llm, make_settings()), FakeRunner()
    reply = await agent.run(_prepared(agent), runner)

    assert reply.response.text == "It has shipped!"
    assert reply.activities == ["did:get_order_status"]
    assert [c.name for c in runner.calls] == ["get_order_status"]
    second = llm.requests[1]
    assert tool_results(second) == [{"status": "succeeded"}]
    assert second.tools  # tools still offered after the first round


async def test_max_rounds_forces_a_text_answer() -> None:
    step = [("get_order_status", {})]
    llm = FakeLLM([step, step, "Okay, stopping here."])
    agent = CompanionAgent(llm, make_settings(tool_max_rounds=2))
    reply = await agent.run(_prepared(agent), FakeRunner())
    assert reply.response.text == "Okay, stopping here."
    assert llm.requests[-1].tool_choice == "none"
    assert len(llm.requests) == 3


async def test_without_runner_tool_calls_are_not_executed() -> None:
    llm = FakeLLM([[("get_order_status", {})]])
    agent = CompanionAgent(llm, make_settings())
    with pytest.raises(AIUnavailableError):  # no text to return
        await agent.run(_prepared(agent), None)


async def test_stream_emits_tool_events() -> None:
    llm = FakeLLM([[("get_order_status", {})], "Ho gaya yaar"])
    agent = CompanionAgent(llm, make_settings())
    events = [e async for e in agent.run_stream(_prepared(agent), FakeRunner())]
    kinds = [type(e).__name__ for e in events]
    assert kinds[:2] == ["ToolStarted", "ToolFinished"]
    assert isinstance(events[0], ToolStarted) and events[0].tool == "get_order_status"
    assert isinstance(events[1], ToolFinished)
    assert "".join(e.text for e in events if isinstance(e, TextDelta)) == "Ho gaya yaar"
    assert isinstance(events[-1], AgentReply)


def test_capabilities_reflect_available_tools() -> None:
    agent = CompanionAgent(FakeLLM(), make_settings())
    with_tools = _prepared(agent).request.instructions
    assert "look up the shopper's orders" in with_tools
    assert "# Using your tools" in with_tools
    # No return, cancel or handoff tools offered → said to be unavailable.
    assert "You cannot: start returns in this chat" in with_tools
    assert "transfer the chat to a person (the shopper can email help@acme.test)" in with_tools

    plain = agent.prepare(_turn(uuid.uuid4())).request.instructions
    assert "# Using your tools" not in plain
