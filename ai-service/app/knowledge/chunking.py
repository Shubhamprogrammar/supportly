"""Splitting a document into overlapping, heading-aware chunks.

Text is first cut into sections at Markdown headings. Each section's paragraphs are
packed into chunks of about ``max_tokens``; consecutive chunks share roughly
``overlap_tokens`` of text so an answer that straddles a boundary is still found.
Every chunk remembers its heading trail, e.g. "Returns > Electronics".
"""

import re
from dataclasses import dataclass

_HEADING = re.compile(r"^(#{1,6})\s+(.+)$")
_SENTENCE = re.compile(r"(?<=[.!?।])\s+")


def estimate_tokens(text: str) -> int:
    """Rough token count (about 4 characters per token for English)."""
    return max(1, len(text) // 4)


@dataclass(frozen=True, slots=True)
class Chunk:
    position: int
    heading: str | None
    content: str
    token_count: int


def _sections(text: str) -> list[tuple[str | None, list[str]]]:
    trail: list[str] = []
    sections: list[tuple[str | None, list[str]]] = []
    current: list[str] = []
    heading: str | None = None
    for block in re.split(r"\n\s*\n", text):
        block = block.strip()
        if not block:
            continue
        lines = block.split("\n")
        match = _HEADING.match(lines[0])
        if match:
            if current:
                sections.append((heading, current))
                current = []
            level = len(match.group(1))
            trail = [*trail[: level - 1], match.group(2).strip()[:120]]
            heading = " > ".join(trail)[:500]
            rest = "\n".join(lines[1:]).strip()
            if rest:
                current.append(rest)
        else:
            current.append(block)
    if current:
        sections.append((heading, current))
    return sections


def _split_long(paragraph: str, max_tokens: int) -> list[str]:
    if estimate_tokens(paragraph) <= max_tokens:
        return [paragraph]
    pieces: list[str] = []
    buffer = ""
    for sentence in _SENTENCE.split(paragraph):
        candidate = f"{buffer} {sentence}".strip()
        if buffer and estimate_tokens(candidate) > max_tokens:
            pieces.append(buffer)
            buffer = sentence
        else:
            buffer = candidate
    if buffer:
        pieces.append(buffer)
    # A single enormous "sentence" (no punctuation): hard-split by characters.
    out: list[str] = []
    for piece in pieces:
        while estimate_tokens(piece) > max_tokens:
            out.append(piece[: max_tokens * 4])
            piece = piece[max_tokens * 4 :]
        if piece:
            out.append(piece)
    return out


def chunk_text(text: str, *, max_tokens: int = 450, overlap_tokens: int = 60) -> list[Chunk]:
    chunks: list[Chunk] = []
    for heading, paragraphs in _sections(text):
        units = [u for p in paragraphs for u in _split_long(p, max_tokens)]
        current: list[str] = []
        for unit in units:
            if current and _size([*current, unit]) > max_tokens:
                chunks.append(_make(len(chunks), heading, current))
                # Carry the tail of this chunk into the next one as overlap, but never so
                # much that the next chunk (overlap + this unit) would exceed the limit.
                carried: list[str] = []
                for previous in reversed(current):
                    candidate = [previous, *carried]
                    if _size(candidate) > overlap_tokens or _size([*candidate, unit]) > max_tokens:
                        break
                    carried = candidate
                current = carried
            current.append(unit)
        if current:
            chunks.append(_make(len(chunks), heading, current))
    return chunks


def _size(units: list[str]) -> int:
    return estimate_tokens("\n\n".join(units))


def _make(position: int, heading: str | None, units: list[str]) -> Chunk:
    content = "\n\n".join(units)
    return Chunk(position, heading, content, estimate_tokens(content))
