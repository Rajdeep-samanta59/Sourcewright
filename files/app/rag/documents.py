"""Extract text from supported uploads without storing original files."""
from io import BytesIO
from pathlib import PurePath

MAX_BYTES = 5 * 1024 * 1024
MAX_CHARS = 100_000
SUPPORTED = {".pdf", ".docx", ".txt", ".md"}


def extract_document(filename: str, data: bytes) -> list[tuple[str, dict]]:
    suffix = PurePath(filename).suffix.lower()
    if suffix not in SUPPORTED:
        raise ValueError("Unsupported document format")
    if suffix == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(BytesIO(data))
        sections = [(page.extract_text() or "", {"page": i}) for i, page in enumerate(reader.pages, 1)]
    elif suffix == ".docx":
        from docx import Document
        doc = Document(BytesIO(data))
        lines = [p.text for p in doc.paragraphs]
        lines.extend(" | ".join(cell.text for cell in row.cells) for table in doc.tables for row in table.rows)
        sections = [("\n".join(lines), {})]
    else:
        sections = [(data.decode("utf-8-sig"), {})]
    sections = [(text, meta) for text, meta in sections if text.strip()]
    if not sections:
        raise ValueError("No readable text found. Scanned PDF images require OCR.")
    if sum(len(text) for text, _ in sections) > MAX_CHARS:
        raise ValueError("Extracted text exceeds 100,000 characters")
    return sections
