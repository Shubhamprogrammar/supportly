"""Document extraction, chunking, the safe page fetcher and internal header parsing."""

import pytest

from app.commerce.models import StoreConfig
from app.core.exceptions import AuthenticationError, ValidationAppError
from app.core.internal_auth import principal_from_headers, store_id_from_headers
from app.knowledge.chunking import chunk_text, estimate_tokens
from app.knowledge.extract import extract_file, html_to_text
from app.knowledge.fetch import fetch_page
from tests.conftest import INTERNAL_KEY, make_settings

POLICY = """# Returns

## Shoes
Unworn shoes can be returned within 30 days of delivery. Keep the box.

## Electronics
Electronics can be returned within 7 days if the seal is unbroken.

# Shipping
We ship across India in 3-5 working days. Orders above 999 ship free.
"""


def test_chunks_keep_their_heading_trail() -> None:
    chunks = chunk_text(POLICY, max_tokens=200, overlap_tokens=20)
    by_heading = {c.heading: c.content for c in chunks}
    assert "within 30 days" in by_heading["Returns > Shoes"]
    assert "7 days" in by_heading["Returns > Electronics"]
    assert "3-5 working days" in by_heading["Shipping"]
    assert [c.position for c in chunks] == list(range(len(chunks)))


def test_long_sections_are_split_with_overlap_and_size_limits() -> None:
    paragraphs = "\n\n".join(f"Paragraph {i}. " + "word " * 22 for i in range(30))
    chunks = chunk_text(paragraphs, max_tokens=150, overlap_tokens=40)
    assert len(chunks) > 5
    assert all(c.token_count <= 150 for c in chunks)
    # Consecutive chunks share text (the overlap).
    first_tail = chunks[0].content.split("\n\n")[-1]
    assert chunks[1].content.startswith(first_tail)


def test_one_giant_sentence_is_hard_split() -> None:
    chunks = chunk_text("x" * 10_000, max_tokens=200, overlap_tokens=0)
    assert all(estimate_tokens(c.content) <= 200 for c in chunks)
    assert "".join(c.content for c in chunks) == "x" * 10_000


def test_html_keeps_headings_and_drops_scripts_and_navigation() -> None:
    html = """<html><head><title>FAQ</title><script>evil()</script></head><body>
    <nav>Home | Shop</nav><main><h1>FAQ</h1><h2>Delivery</h2><p>We deliver in 3 days.</p>
    <ul><li>Free above 999</li></ul></main><footer>(c) Acme</footer></body></html>"""
    text = html_to_text(html)
    assert "# FAQ" in text and "## Delivery" in text and "- Free above 999" in text
    assert "evil" not in text and "Home | Shop" not in text and "(c) Acme" not in text


def test_unsupported_and_broken_files_are_rejected() -> None:
    with pytest.raises(ValidationAppError, match="Unsupported"):
        extract_file("sheet.xlsx", b"PK...")
    with pytest.raises(ValidationAppError, match="couldn't be read"):
        extract_file("policy.pdf", b"not really a pdf")
    assert extract_file("notes.md", b"# Hi\n\nThere") == "# Hi\n\nThere"


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:4000/internal/stores",
        "http://localhost/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/",
        "http://[::1]/",
        "file:///etc/passwd",
        "ftp://example.com/x",
        "http://user:pass@example.com/",
    ],
)
async def test_fetcher_refuses_private_and_non_http_targets(url: str) -> None:
    with pytest.raises(ValidationAppError):
        await fetch_page(url, timeout_seconds=2)


def test_internal_headers_are_required_and_validated() -> None:
    settings = make_settings()
    good = {"x-internal-key": INTERNAL_KEY, "x-store-id": "store_1", "x-customer-id": "cust_1"}
    principal = principal_from_headers(
        {**good, "x-customer-verified": "TRUE", "x-customer-name": "Asha%20%3Cb%3E"}, settings
    )
    assert (principal.store_id, principal.customer_id, principal.verified) == (
        "store_1",
        "cust_1",
        True,
    )
    assert principal.display_name == "Asha  b"  # decoded, tags neutralised
    assert principal_from_headers(good, settings).verified is False

    with pytest.raises(AuthenticationError):
        store_id_from_headers({**good, "x-internal-key": "nope"}, settings)
    with pytest.raises(AuthenticationError):
        store_id_from_headers({"x-store-id": "store_1"}, settings)
    with pytest.raises(ValidationAppError):
        store_id_from_headers({**good, "x-store-id": "../etc"}, settings)
    with pytest.raises(ValidationAppError):
        principal_from_headers({**good, "x-customer-id": ""}, settings)


def test_store_config_from_api_is_defensive() -> None:
    config = StoreConfig.from_api(
        {
            "storeId": "s1",
            "storeName": "Acme",
            "tone": "pirate",  # unknown → default
            "allowedActions": ["returns"],
            "bannedTopics": ["politics"] * 100,
        }
    )
    assert config.tone.value == "friendly"
    assert config.allows("returns") and not config.allows("cancellations")
    assert len(config.banned_topics) == 30
    assert config.memory_enabled and config.handoff_enabled
