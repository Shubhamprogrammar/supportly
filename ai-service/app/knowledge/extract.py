"""Turning uploaded files and web pages into plain text with Markdown-style headings.

Headings are kept as ``#`` lines so the chunker can attach each chunk to the
section it came from ("Returns > Electronics"), which helps both retrieval and
showing the shopper where an answer came from.
"""

import io
import re

from bs4 import BeautifulSoup
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from app.core.exceptions import ValidationAppError

TEXT_TYPES = {".txt", ".md", ".markdown"}
HTML_TYPES = {".html", ".htm"}
PDF_TYPES = {".pdf"}
SUPPORTED_EXTENSIONS = TEXT_TYPES | HTML_TYPES | PDF_TYPES

_BLANK_RUNS = re.compile(r"\n{3,}")
_SPACES = re.compile(r"[ \t ]+")


def extension(filename: str) -> str:
    dot = filename.rfind(".")
    return filename[dot:].lower() if dot != -1 else ""


def normalise(text: str) -> str:
    lines = [_SPACES.sub(" ", line).strip() for line in text.replace("\r\n", "\n").split("\n")]
    return _BLANK_RUNS.sub("\n\n", "\n".join(lines)).strip()


def extract_file(filename: str, data: bytes) -> str:
    ext = extension(filename)
    if ext in TEXT_TYPES:
        return normalise(_decode(data))
    if ext in HTML_TYPES:
        return html_to_text(_decode(data))
    if ext in PDF_TYPES:
        return pdf_to_text(data)
    raise ValidationAppError(
        "Unsupported file type. Upload a PDF, Markdown, text or HTML file.",
        details={"supported": sorted(SUPPORTED_EXTENSIONS)},
    )


def _decode(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def pdf_to_text(data: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ValidationAppError("This PDF is password-protected.")
        pages = [page.extract_text() or "" for page in reader.pages]
    except (PdfReadError, ValueError, KeyError) as exc:
        raise ValidationAppError("This PDF couldn't be read.") from exc
    text = normalise("\n\n".join(pages))
    if not text:
        raise ValidationAppError("No text found in this PDF (it may be a scanned image).")
    return text


def html_to_text(html: str) -> str:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "header", "form"]):
        tag.decompose()
    main = soup.find("main") or soup.find("article") or soup.body or soup
    parts: list[str] = []
    for element in main.find_all(["h1", "h2", "h3", "h4", "p", "li", "td", "th", "dt", "dd"]):
        text = element.get_text(" ", strip=True)
        if not text:
            continue
        if element.name in {"h1", "h2", "h3", "h4"}:
            parts.append(f"{'#' * int(element.name[1])} {text}")
        elif element.name == "li":
            parts.append(f"- {text}")
        else:
            parts.append(text)
    if not parts:  # pages built from plain divs
        parts = [main.get_text("\n", strip=True)]
    return normalise("\n\n".join(parts))


def html_title(html: str) -> str | None:
    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.get_text(strip=True) if soup.title else ""
    return title[:300] or None
