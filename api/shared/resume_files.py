"""Reading an uploaded resume file: PDF or Word (.docx), text only.

The file type comes from the file's first bytes, never from its name or the
browser's Content-Type: a PDF starts with "%PDF-", a .docx is a zip that
holds word/document.xml. Both readers are pure Python (pypdf, python-docx).
"""
import io
import zipfile

from .http import ApiError

MAX_UPLOAD_BYTES = 2 * 1024 * 1024
MIN_TEXT_CHARS = 80
MAX_TEXT_CHARS = 20000
CONTENT_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def detect_kind(data):
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                if "word/document.xml" in zf.namelist():
                    return "docx"
        except zipfile.BadZipFile:
            return None
    return None


def _pdf_text(data):
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        raise ApiError(400, "That PDF is password-protected. Upload an unlocked copy.")
    return "\n".join((page.extract_text() or "") for page in reader.pages[:6])


def _docx_text(data):
    from docx import Document

    doc = Document(io.BytesIO(data))
    lines = [p.text for p in doc.paragraphs]
    for table in doc.tables:  # some templates lay out dates and places in tables
        for row in table.rows:
            lines.append(" | ".join(cell.text.strip() for cell in row.cells if cell.text.strip()))
    return "\n".join(lines)


def read_upload(data):
    """(kind, text) for an uploaded resume, or a 400 that says what to do instead."""
    if not data:
        raise ApiError(400, "Choose a PDF or Word (.docx) file to upload")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ApiError(400, "That file is over 2 MB. Upload a smaller PDF or Word file.")
    kind = detect_kind(data)
    if kind is None:
        raise ApiError(400, "Upload a PDF or a Word (.docx) file")
    try:
        text = _pdf_text(data) if kind == "pdf" else _docx_text(data)
    except ApiError:
        raise
    except Exception:
        raise ApiError(400, "We couldn't read that file. Try another copy, or fill in the form.")
    text = "\n".join(line.rstrip() for line in text.splitlines()).strip()
    if len(text) < MIN_TEXT_CHARS:
        raise ApiError(400, "We couldn't find any text in that file (is it a scanned image?). "
                            "Fill in the form instead.")
    return kind, text[:MAX_TEXT_CHARS]
