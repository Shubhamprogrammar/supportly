"""Store tools through /chat, /chat/stream, /voice/turn and the /tools API."""

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.redis import RedisClient
from app.models.productivity import ToolExecution
from tests.conftest import _client_for, as_shopper, build_app
from tests.fakes import FakeCommerce, FakeLLM, FakeWebSearch, fake_wav, make_store, tool_results

API = "/api/v1"

ORDER = [("get_order_status", {"order_number": "#1042"})]
RETURN = [
    ("start_return", {"order_number": "1042", "reason": "Too small for me", "item_skus": None})
]


def _confirm(confirmation_id: str) -> list:
    return [("confirm_pending_action", {"confirmation_id": confirmation_id, "decision": "approve"})]


async def test_chat_looks_up_order_and_returns_a_card(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([ORDER, "Your order #1042 has shipped with BlueDart."])
    commerce = FakeCommerce()
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        headers = as_shopper(client)
        response = await client.post(
            f"{API}/chat", json={"message": "Where is my order #1042?"}, headers=headers
        )
        body = response.json()
        assert response.status_code == 200, body
        [action] = body["actions"]
        assert action["tool"] == "get_order_status" and action["status"] == "succeeded"
        # The shopper gets a card; the model gets the order data without the card.
        assert action["display"]["type"] == "order"
        assert action["display"]["order"]["fulfillment"]["trackingNumber"] == "BD123"
        [result] = tool_results(llm.requests[1])
        assert result["result"]["order"]["status"] == "shipped"
        assert "display" not in result["result"]

    # The "#" is stripped and the lookup is scoped to this store and shopper.
    assert ("get_order", ("store_test", "cust_1", "1042"), {}) in commerce.calls
    assert "# Using your tools" in llm.requests[0].instructions
    assert "Acme Shoes" in llm.requests[0].instructions
    assert {t.name for t in llm.requests[0].tools} >= {
        "get_order_status",
        "search_knowledge_base",
        "handoff_to_human",
    }


async def test_unverified_shopper_is_asked_to_verify(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([ORDER, "Please tap Verify first."])
    commerce = FakeCommerce()
    commerce.unverified.add("cust_1")
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        headers = as_shopper(client, verified=False)
        body = (
            await client.post(f"{API}/chat", json={"message": "order 1042?"}, headers=headers)
        ).json()
    assert body["actions"][0]["status"] == "failed"
    assert body["actions"][0]["error_code"] == "verification_required"
    assert tool_results(llm.requests[1])[0]["error_code"] == "verification_required"
    assert "This shopper is NOT verified yet" in llm.requests[0].instructions


async def test_someone_elses_order_is_not_found(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([ORDER, "I couldn't find that order."])
    app = build_app(infra_settings, db_session, redis_client, llm)
    async for client in _client_for(app):
        headers = as_shopper(client, "cust_2")
        body = (
            await client.post(f"{API}/chat", json={"message": "order 1042?"}, headers=headers)
        ).json()
    assert body["actions"][0]["error_code"] == "not_found"


async def test_return_needs_confirmation_and_an_explicit_yes(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([RETURN, "Shall I start the return?"])
    commerce = FakeCommerce()
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        headers = as_shopper(client)
        first = (
            await client.post(
                f"{API}/chat", json={"message": "I want to return order 1042"}, headers=headers
            )
        ).json()
        [action] = first["actions"]
        assert action["status"] == "awaiting_confirmation"
        confirmation_id = action["confirmation"]["confirmation_id"]
        assert "order #1042" in action["confirmation"]["summary"]
        assert commerce.returns == []  # nothing happened yet

        # Not a clear yes: the model tries to approve anyway and is refused.
        cid = first["conversation"]["id"]
        llm._replies += [_confirm(confirmation_id), "Okay, I'll wait."]  # noqa: SLF001
        await client.post(
            f"{API}/chat",
            json={"conversation_id": cid, "message": "hmm wait, nahi"},
            headers=headers,
        )
        assert tool_results(llm.requests[-1])[0]["error_code"] == "user_did_not_confirm"
        assert f"confirmation_id={confirmation_id}" in llm.requests[-2].instructions
        assert commerce.returns == []

        # An explicit yes: now it runs.
        llm._replies += [_confirm(confirmation_id), "Done, return R-1042 is started."]  # noqa: SLF001
        third = (
            await client.post(
                f"{API}/chat",
                json={"conversation_id": cid, "message": "haan kar do"},
                headers=headers,
            )
        ).json()
        assert third["actions"][0]["status"] == "succeeded"
        assert tool_results(llm.requests[-1])[0]["status"] == "succeeded"
    [created] = commerce.returns
    assert created["returnNumber"] == "R-1042" and created["conversationId"] == cid


async def test_ineligible_return_is_not_even_proposed(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    pending_return = [
        ("start_return", {"order_number": "1043", "reason": "Changed my mind", "item_skus": None})
    ]
    llm = FakeLLM([pending_return, "That order can't be returned yet."])
    app = build_app(infra_settings, db_session, redis_client, llm)
    async for client in _client_for(app):
        body = (
            await client.post(
                f"{API}/chat", json={"message": "return 1043"}, headers=as_shopper(client)
            )
        ).json()
    assert body["actions"][0]["status"] == "failed"
    assert body["actions"][0]["error_code"] == "not_eligible"


async def test_store_switches_off_cancellations(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM(["I can't cancel orders here."])
    commerce = FakeCommerce(make_store(allowed_actions=frozenset({"returns"})))
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        await client.post(
            f"{API}/chat", json={"message": "cancel 1043"}, headers=as_shopper(client)
        )
    offered = {t.name for t in llm.requests[0].tools}
    assert "cancel_order" not in offered and "start_return" in offered
    assert "cancel orders in this chat" in llm.requests[0].instructions


async def test_api_approve_and_reject(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM()
    commerce = FakeCommerce()
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        headers = as_shopper(client)
        other = as_shopper(client, "other@example.com")
        ids = []
        for _ in range(2):
            llm._replies += [RETURN, "Confirm?"]  # noqa: SLF001
            body = (
                await client.post(f"{API}/chat", json={"message": "return it"}, headers=headers)
            ).json()
            ids.append(body["actions"][0]["confirmation"]["confirmation_id"])

        c1, c2 = ids
        assert (
            await client.post(f"{API}/tools/confirmations/{c1}/approve", headers=other)
        ).status_code == 404
        approved = await client.post(f"{API}/tools/confirmations/{c1}/approve", headers=headers)
        assert approved.json()["status"] == "succeeded"
        assert len(commerce.returns) == 1
        again = await client.post(f"{API}/tools/confirmations/{c1}/approve", headers=headers)
        assert again.status_code == 409

        rejected = await client.post(f"{API}/tools/confirmations/{c2}/reject", headers=headers)
        assert rejected.json()["status"] == "cancelled"
    assert len(commerce.returns) == 1


async def test_expired_confirmation_cannot_be_approved(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([RETURN, "Confirm?"])
    commerce = FakeCommerce()
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        headers = as_shopper(client)
        body = (
            await client.post(f"{API}/chat", json={"message": "return"}, headers=headers)
        ).json()
        cid = body["actions"][0]["confirmation"]["confirmation_id"]
        await db_session.execute(
            update(ToolExecution).values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
        )
        await db_session.commit()
        response = await client.post(f"{API}/tools/confirmations/{cid}/approve", headers=headers)
        assert response.status_code == 409
        assert "expired" in response.json()["error"]["message"]
    assert commerce.returns == []


async def test_handoff_tool_summarises_and_opens_a_ticket(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    summary = {
        "issue": "Parcel arrived damaged.",
        "attempted": "Checked order 1042.",
        "order_numbers": ["1042"],
        "sentiment": "frustrated",
        "next_step": "Offer a replacement.",
        "language": "Hinglish",
    }
    llm = FakeLLM(
        [
            [("handoff_to_human", {"reason": "Damaged item", "priority": "high"})],
            "A person from our team will take over now.",
        ],
        json_replies=[summary],
    )
    commerce = FakeCommerce()
    app = build_app(infra_settings, db_session, redis_client, llm, commerce=commerce)
    async for client in _client_for(app):
        body = (
            await client.post(
                f"{API}/chat",
                json={"message": "mera parcel toota hua aaya hai, kisi insaan se baat karao"},
                headers=as_shopper(client),
            )
        ).json()
    [action] = body["actions"]
    assert action["status"] == "succeeded"
    assert action["display"] == {"type": "handoff", "ticketNumber": 101}
    [handoff] = commerce.handoffs
    assert handoff["conversationId"] == body["conversation"]["id"]
    assert handoff["priority"] == "high" and handoff["requestedBy"] == "assistant"
    assert handoff["summary"]["sentiment"] == "frustrated"
    # The shopper's current message (not yet saved) was part of what was summarised.
    assert "toota hua" in llm.json_requests[0].messages[0].content


async def test_stream_emits_tool_events(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([ORDER, "It has shipped!"])
    async for client in _client_for(build_app(infra_settings, db_session, redis_client, llm)):
        raw = (
            await client.post(
                f"{API}/chat/stream",
                json={"message": "where is 1042"},
                headers=as_shopper(client),
            )
        ).text
    events = []
    for block in raw.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        if "event" in fields:
            events.append((fields["event"], json.loads(fields["data"])))
    names = [n for n, _ in events]
    assert names[:3] == ["start", "tool_started", "tool"]
    assert events[2][1]["status"] == "succeeded"
    assert events[2][1]["display"]["type"] == "order"
    assert names[-1] == "done"
    assert events[-1][1]["actions"][0]["tool"] == "get_order_status"


async def test_voice_turn_can_use_tools(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    llm = FakeLLM([ORDER, "Shipped!"])
    async for client in _client_for(build_app(infra_settings, db_session, redis_client, llm)):
        body = (
            await client.post(
                f"{API}/voice/turn",
                files={"file": ("a.wav", fake_wav(), "audio/wav")},
                headers=as_shopper(client),
            )
        ).json()
    assert body["actions"][0]["tool"] == "get_order_status"


async def test_web_search_only_offered_when_configured(
    infra_settings: Settings, db_session: AsyncSession, redis_client: RedisClient
) -> None:
    search = FakeWebSearch()
    llm = FakeLLM([[("search_web", {"query": "Pune weather today"})], "Pune mein aaj dhoop hai."])
    app = build_app(infra_settings, db_session, redis_client, llm, web_search=search)
    async for client in _client_for(app):
        headers = as_shopper(client)
        tools = {t["name"] for t in (await client.get(f"{API}/tools", headers=headers)).json()}
        await client.post(f"{API}/chat", json={"message": "aaj Pune ka mausam?"}, headers=headers)
    assert "search_web" in tools
    assert search.queries == ["Pune weather today"]


async def test_tools_list_without_search(db_client) -> None:
    headers = as_shopper(db_client)
    tools = {
        t["name"]: t["confirmation"]
        for t in (await db_client.get(f"{API}/tools", headers=headers)).json()
    }
    assert "search_web" not in tools
    assert tools["start_return"] == "always"
    assert tools["cancel_order"] == "always"
    assert tools["get_order_status"] == "never"
