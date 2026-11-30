"""ToolExecutor against real PostgreSQL: validation, store scoping, confirmations, audit."""

import json
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm import ToolCall
from app.commerce.context import ShopperContext
from app.commerce.models import Principal
from app.core.config import Settings
from app.models.productivity import ToolExecution
from app.models.user import User, UserPreferences, UserProfile
from app.tools.defaults import build_registry
from app.tools.executor import ToolExecutor, build_tool_context
from tests.fakes import TEST_STORE_ID, FakeCommerce, FakeEmbeddings, FakeLLM


async def _user(session: AsyncSession, customer_id: str) -> User:
    user = User(store_id=TEST_STORE_ID, external_id=customer_id)
    user.profile = UserProfile()
    user.preferences = UserPreferences()
    session.add(user)
    await session.commit()
    return user


def _executor(
    session: AsyncSession,
    settings: Settings,
    user: User,
    commerce: FakeCommerce,
    text: str = "do it",
) -> ToolExecutor:
    async def ensure() -> None:
        return None

    shopper = ShopperContext(
        principal=Principal(store_id=TEST_STORE_ID, customer_id=user.external_id, verified=True),
        store=commerce.store,
        commerce=commerce,
    )
    ctx = build_tool_context(
        session=session,
        settings=settings,
        user=user,
        profile=user.profile,
        conversation_id=None,
        user_message=text,
        now=datetime.now(UTC),
        shopper=shopper,
    )
    registry = build_registry(settings, FakeEmbeddings(), None, FakeLLM())
    return ToolExecutor(
        registry.for_store(commerce.store), ctx, ensure_conversation=ensure, settings=settings
    )


def _call(name: str, args) -> ToolCall:
    return ToolCall(
        call_id="c1", name=name, arguments=args if isinstance(args, str) else json.dumps(args)
    )


async def _executions(session: AsyncSession, user: User) -> list[ToolExecution]:
    return list(
        (await session.scalars(select(ToolExecution).where(ToolExecution.user_id == user.id))).all()
    )


async def test_rejected_calls_are_audited_and_explained(
    db_session: AsyncSession, infra_settings: Settings
) -> None:
    user = await _user(db_session, "cust_1")
    commerce = FakeCommerce()
    settings = infra_settings.model_copy(update={"tool_max_calls_per_turn": 10})
    executor = _executor(db_session, settings, user, commerce)
    cases = [
        (_call("rm_rf", {}), "unknown_tool"),
        (_call("get_order_status", "{not json"), "invalid_json"),
        (_call("get_order_status", {}), "invalid_arguments"),  # missing field
        (
            _call("get_order_status", {"order_number": "1042", "customer_id": "cust_2"}),
            "invalid_arguments",  # the model can't pick whose orders to read
        ),
        (_call("get_order_status", {"order_number": "10 42; drop"}), "invalid_arguments"),
        (_call("get_order_status", {"order_number": "9999"}), "not_found"),
    ]
    for call, code in cases:
        payload = json.loads((await executor.run(call)).result.output)
        assert payload["status"] == "error" and payload["error_code"] == code, (call.name, payload)
    executions = await _executions(db_session, user)
    assert len(executions) == len(cases)
    # Only the last (valid) call reached the store backend.
    assert [c[0] for c in commerce.calls] == ["get_order"]


async def test_lookups_are_scoped_to_the_shopper(
    db_session: AsyncSession, infra_settings: Settings
) -> None:
    intruder = await _user(db_session, "cust_2")
    commerce = FakeCommerce()
    executor = _executor(db_session, infra_settings, intruder, commerce)
    lookup = await executor.run(_call("get_order_status", {"order_number": "1042"}))
    cancel = await executor.run(_call("cancel_order", {"order_number": "1043", "reason": "nope"}))
    assert json.loads(lookup.result.output)["error_code"] == "not_found"
    # No confirmation is offered for someone else's order.
    assert json.loads(cancel.result.output)["error_code"] == "not_found"
    assert commerce.cancelled == []


async def test_cancel_requires_confirmation_and_does_nothing_yet(
    db_session: AsyncSession, infra_settings: Settings
) -> None:
    user = await _user(db_session, "cust_1")
    commerce = FakeCommerce()
    outcome = await _executor(db_session, infra_settings, user, commerce).run(
        _call("cancel_order", {"order_number": "1043", "reason": "Ordered by mistake"})
    )
    payload = json.loads(outcome.result.output)
    assert payload["status"] == "confirmation_required"
    assert "Cancel order #1043" in payload["action"]
    assert outcome.activity.confirmation is not None
    assert commerce.cancelled == []


async def test_shipped_order_cannot_be_cancelled(
    db_session: AsyncSession, infra_settings: Settings
) -> None:
    user = await _user(db_session, "cust_1")
    outcome = await _executor(db_session, infra_settings, user, FakeCommerce()).run(
        _call("cancel_order", {"order_number": "1042", "reason": "Too slow"})
    )
    assert json.loads(outcome.result.output)["error_code"] == "cannot_cancel"


async def test_per_turn_call_cap(db_session: AsyncSession, infra_settings: Settings) -> None:
    user = await _user(db_session, "cust_1")
    settings = infra_settings.model_copy(update={"tool_max_calls_per_turn": 2})
    executor = _executor(db_session, settings, user, FakeCommerce())
    codes = []
    for _ in range(3):
        out = json.loads((await executor.run(_call("list_my_orders", {"limit": 3}))).result.output)
        codes.append(out.get("error_code"))
    assert codes == [None, None, "too_many_tool_calls"]


async def test_confirmation_cannot_be_approved_in_the_turn_that_created_it(
    db_session: AsyncSession, infra_settings: Settings
) -> None:
    """A prompt-injected "cancel + approve" in one turn must not run, even if the user said yes."""
    user = await _user(db_session, "cust_1")
    commerce = FakeCommerce()
    executor = _executor(db_session, infra_settings, user, commerce, text="ok")

    requested = json.loads(
        (
            await executor.run(
                _call("cancel_order", {"order_number": "1043", "reason": "Changed my mind"})
            )
        ).result.output
    )
    approve = {"confirmation_id": requested["confirmation_id"], "decision": "approve"}
    refused = json.loads(
        (await executor.run(_call("confirm_pending_action", approve))).result.output
    )
    assert refused["error_code"] == "confirmation_not_answered"
    assert commerce.cancelled == []

    # Next turn, the shopper answers: now it may run. (A new turn reloads the user.)
    await db_session.refresh(user, ["profile"])
    later = _executor(db_session, infra_settings, user, commerce, text="haan kar do")
    done = json.loads((await later.run(_call("confirm_pending_action", approve))).result.output)
    assert done["status"] == "succeeded"
    assert commerce.cancelled == ["1043"]
