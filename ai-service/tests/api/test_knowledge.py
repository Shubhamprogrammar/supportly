"""Knowledge base API: add documents, background indexing, hybrid search, store separation."""

import httpx

from app.core.background import InlineTaskRunner
from tests.conftest import as_shopper, internal_headers
from tests.fakes import FakeEmbeddings, FakeLLM, tool_results

API = "/api/v1/knowledge"

RETURNS = """# Return policy

## Shoes
Unworn shoes can be returned within 30 days of delivery for a full refund.

## Sale items
Items bought in a sale cannot be returned, only exchanged for a different size.
"""

SHIPPING = """# Shipping
Orders ship within 2 days. Delivery across India takes 3 to 5 working days.
Cash on delivery is available for orders below 5000 rupees.
"""


async def _add(client: httpx.AsyncClient, title: str, text: str, store: str = "store_test") -> dict:
    response = await client.post(
        f"{API}/documents/text",
        json={"title": title, "text": text},
        headers=internal_headers(store),
    )
    assert response.status_code == 202, response.text
    return response.json()


async def test_document_is_indexed_in_the_background(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner
) -> None:
    document = await _add(db_client, "Returns", RETURNS)
    assert document["status"] == "processing" and document["chunk_count"] == 0
    await task_runner.run_pending()
    ready = (
        await db_client.get(f"{API}/documents/{document['id']}", headers=internal_headers())
    ).json()
    assert ready["status"] == "ready" and ready["chunk_count"] == 2
    listed = (await db_client.get(f"{API}/documents", headers=internal_headers())).json()
    assert [d["id"] for d in listed] == [document["id"]]


async def test_hybrid_search_finds_the_right_section(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner
) -> None:
    await _add(db_client, "Returns", RETURNS)
    await _add(db_client, "Shipping", SHIPPING)
    await task_runner.run_pending()

    found = (
        await db_client.post(
            f"{API}/search",
            json={"query": "can I return sale items?"},
            headers=internal_headers(),
        )
    ).json()["results"]
    assert found[0]["heading"] == "Return policy > Sale items"
    assert found[0]["keyword_match"] is True

    cod = (
        await db_client.post(
            f"{API}/search", json={"query": "cash on delivery"}, headers=internal_headers()
        )
    ).json()["results"]
    assert cod[0]["document_title"] == "Shipping"


async def test_documents_are_separate_per_store(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner
) -> None:
    document = await _add(db_client, "Returns", RETURNS, store="store_a")
    await task_runner.run_pending()
    other = internal_headers("store_b")
    assert (await db_client.get(f"{API}/documents", headers=other)).json() == []
    assert (
        await db_client.get(f"{API}/documents/{document['id']}", headers=other)
    ).status_code == 404
    assert (
        await db_client.delete(f"{API}/documents/{document['id']}", headers=other)
    ).status_code == 404
    results = (
        await db_client.post(f"{API}/search", json={"query": "return shoes"}, headers=other)
    ).json()["results"]
    assert results == []


async def test_delete_and_reindex(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner
) -> None:
    document = await _add(db_client, "Returns", RETURNS)
    await task_runner.run_pending()
    path = f"{API}/documents/{document['id']}"
    again = await db_client.post(f"{path}/reindex", headers=internal_headers())
    assert again.json()["status"] == "processing"
    await task_runner.run_pending()
    assert (await db_client.get(path, headers=internal_headers())).json()["chunk_count"] == 2
    assert (await db_client.delete(path, headers=internal_headers())).status_code == 204
    assert (await db_client.get(path, headers=internal_headers())).status_code == 404


async def test_file_upload_and_bad_files(db_client: httpx.AsyncClient) -> None:
    ok = await db_client.post(
        f"{API}/documents/file",
        files={"file": ("faq.md", RETURNS.encode(), "text/markdown")},
        headers=internal_headers(),
    )
    assert ok.status_code == 202 and ok.json()["title"] == "faq"
    bad = await db_client.post(
        f"{API}/documents/file",
        files={"file": ("data.xlsx", b"PK", "application/octet-stream")},
        headers=internal_headers(),
    )
    assert bad.status_code == 422


async def test_failed_indexing_is_reported(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner, fake_embeddings: FakeEmbeddings
) -> None:
    document = await _add(db_client, "Returns", RETURNS)
    fake_embeddings.fail = True
    await task_runner.run_pending()
    failed = (
        await db_client.get(f"{API}/documents/{document['id']}", headers=internal_headers())
    ).json()
    assert failed["status"] == "failed" and "unavailable" in failed["error"]


async def test_assistant_answers_from_the_documents(
    db_client: httpx.AsyncClient, task_runner: InlineTaskRunner, fake_llm: FakeLLM
) -> None:
    await _add(db_client, "Returns", RETURNS)
    await task_runner.run_pending()
    fake_llm._replies += [  # noqa: SLF001
        [("search_knowledge_base", {"query": "return sale items"})],
        "Sale items can't be returned, but you can exchange them for another size.",
    ]
    body = (
        await db_client.post(
            "/api/v1/chat",
            json={"message": "sale wala item return ho sakta hai?"},
            headers=as_shopper(),
        )
    ).json()
    [action] = body["actions"]
    assert action["display"] == {"type": "sources", "items": ["Returns"]}
    [result] = tool_results(fake_llm.requests[1])
    assert any("exchanged" in r["text"] for r in result["result"]["results"])
    listed = (await db_client.get(f"{API}/documents", headers=internal_headers())).json()
    assert listed[0]["times_used"] == 1
