"""Handover, summaries, draft replies and messages appended from the support inbox."""

import httpx

from tests.conftest import as_shopper
from tests.fakes import FakeCommerce, FakeLLM

API = "/api/v1"


async def _conversation(client: httpx.AsyncClient, headers: dict) -> str:
    body = (
        await client.post(f"{API}/chat", json={"message": "my parcel is damaged"}, headers=headers)
    ).json()
    return body["conversation"]["id"]


async def test_customer_requested_handoff_opens_a_ticket(
    db_client: httpx.AsyncClient, fake_llm: FakeLLM, fake_commerce: FakeCommerce
) -> None:
    headers = as_shopper(db_client)
    cid = await _conversation(db_client, headers)
    fake_llm._json_replies.append(  # noqa: SLF001
        {
            "issue": "Damaged parcel",
            "attempted": "Nothing yet",
            "order_numbers": [],
            "sentiment": "frustrated",
            "next_step": "Ask for a photo",
            "language": "English",
        }
    )
    response = await db_client.post(
        f"{API}/assist/handoff",
        json={"conversation_id": cid, "reason": "Customer asked for a person"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["ticketNumber"] == 101
    [handoff] = fake_commerce.handoffs
    assert handoff["requestedBy"] == "customer" and handoff["customerId"] == "cust_1"
    assert handoff["summary"]["next_step"] == "Ask for a photo"
    assert "my parcel is damaged" in fake_llm.json_requests[0].messages[0].content


async def test_summary_falls_back_when_the_model_fails(
    db_client: httpx.AsyncClient, fake_llm: FakeLLM
) -> None:
    headers = as_shopper(db_client)
    cid = await _conversation(db_client, headers)
    fake_llm._fail = True  # noqa: SLF001
    response = await db_client.post(
        f"{API}/assist/summary", json={"conversation_id": cid, "reason": "Refund"}, headers=headers
    )
    assert response.status_code == 200
    assert response.json()["issue"] == "Refund"


async def test_suggest_reply_and_append_agent_messages(
    db_client: httpx.AsyncClient, fake_llm: FakeLLM
) -> None:
    headers = as_shopper(db_client)
    cid = await _conversation(db_client, headers)

    appended = await db_client.post(
        f"{API}/conversations/{cid}/messages",
        json={
            "messages": [
                {"role": "assistant", "author": "agent", "content": "Hi, I'm Neha from support."},
                {"role": "user", "author": "customer", "content": "Hi Neha, it's broken."},
            ]
        },
        headers=headers,
    )
    assert appended.status_code == 201
    assert appended.json()[0]["metadata"] == {"author": "agent"}

    fake_llm._replies.append("Sorry about that! Could you share a photo?")  # noqa: SLF001
    draft = await db_client.post(
        f"{API}/assist/suggest-reply",
        json={"conversation_id": cid, "note": "ask for a photo"},
        headers=headers,
    )
    assert draft.json() == {"reply": "Sorry about that! Could you share a photo?"}
    prompt = fake_llm.requests[-1].messages[0].content
    assert "Support agent: Hi, I'm Neha from support." in prompt
    assert "ask for a photo" in prompt

    # The next AI turn sees the agent's part of the conversation too.
    await db_client.post(
        f"{API}/chat", json={"conversation_id": cid, "message": "thanks"}, headers=headers
    )
    assert "Hi Neha, it's broken." in [m.content for m in fake_llm.requests[-1].messages]


async def test_other_shoppers_cannot_use_a_conversation(db_client: httpx.AsyncClient) -> None:
    cid = await _conversation(db_client, as_shopper(db_client))
    intruder = as_shopper(db_client, "cust_2")
    for path, body in [
        ("assist/summary", {"conversation_id": cid}),
        ("assist/suggest-reply", {"conversation_id": cid}),
        (
            f"conversations/{cid}/messages",
            {"messages": [{"role": "user", "author": "customer", "content": "x"}]},
        ),
    ]:
        assert (
            await db_client.post(f"{API}/{path}", json=body, headers=intruder)
        ).status_code == 404, path
