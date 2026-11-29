"""Previews of a chat's deliverables for the UI's preview pane.

One shape for every file the pane can show:

- ``kind``: ``html`` (served at ``/view``, as before), ``image``, ``pdf``,
  ``docx`` / ``xlsx`` / ``pptx`` (and their legacy and ODF siblings),
  ``text``, or ``none``;
- ``text``: the file as readable text (the reading view: selectable, so the
  user can quote a passage to the agent), from the same reader the agent
  uses (``documents.intake.read_any``);
- ``pages``: how many page images exist, rendered on request
  (``page_png``) from a PDF — the file itself, or a LibreOffice conversion.

Conversions and renders are cached under ``state/previews/`` by the file's
size and mtime, so a rewrite shows on the next request and nothing else
recomputes. Renders take the process-wide PDFium lock the tools use.
"""

from __future__ import annotations

import hashlib
import threading
from pathlib import Path
from typing import Any, Optional

from .providers.tool_exec import _group_lock

OFFICE = {".docx", ".doc", ".rtf", ".odt", ".wps", ".xlsx", ".xls", ".ods", ".pptx", ".ppt", ".odp"}
IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
TEXT = {".md", ".txt", ".csv", ".json"}
MAX_TEXT_CHARS = 400_000
_convert_lock = threading.Lock()


def kind_of(path: Path) -> str:
    s = path.suffix.lower()
    if s in {".html", ".htm"}:
        return "html"
    if s in IMAGES:
        return "image"
    if s == ".pdf":
        return "pdf"
    if s in {".docx", ".doc", ".rtf", ".odt", ".wps"}:
        return "docx"
    if s in {".xlsx", ".xls", ".ods"}:
        return "xlsx"
    if s in {".pptx", ".ppt", ".odp"}:
        return "pptx"
    if s in TEXT:
        return "text"
    return "none"


def _key(path: Path) -> str:
    st = path.stat()
    return hashlib.sha256(f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:24]


def _cache(state_dir: Path, path: Path) -> Path:
    d = state_dir / "previews" / _key(path)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _as_pdf(state_dir: Path, path: Path) -> Optional[Path]:
    """The file as a PDF: itself, or a cached LibreOffice conversion."""
    if path.suffix.lower() == ".pdf":
        return path
    if path.suffix.lower() not in OFFICE:
        return None
    out = _cache(state_dir, path)
    pdf = out / f"{path.stem}.pdf"
    if pdf.is_file():
        return pdf
    from .documents.soffice import convert

    with _convert_lock:
        if pdf.is_file():
            return pdf
        try:
            return convert(path, out, "pdf", timeout=120)
        except Exception:  # noqa: BLE001 — no soffice, or a file it cannot open: text only
            return None


def page_count(state_dir: Path, path: Path) -> int:
    pdf = _as_pdf(state_dir, path)
    if pdf is None:
        return 0
    import pypdfium2 as pdfium

    with _group_lock("pdfium"):
        doc = pdfium.PdfDocument(str(pdf))
        try:
            return len(doc)
        finally:
            doc.close()


def page_png(state_dir: Path, path: Path, page: int, *, width: int = 1100) -> Optional[Path]:
    """Page ``page`` (1-based) as a PNG about ``width`` pixels wide."""
    pdf = _as_pdf(state_dir, path)
    if pdf is None:
        return None
    out = _cache(state_dir, path) / f"page-{page}-{width}.png"
    if out.is_file():
        return out
    import pypdfium2 as pdfium

    with _group_lock("pdfium"):
        doc = pdfium.PdfDocument(str(pdf))
        try:
            if not 1 <= page <= len(doc):
                return None
            pg = doc[page - 1]
            try:
                scale = max(0.5, min(4.0, width / max(1.0, pg.get_width())))
                pg.render(scale=scale).to_pil().save(out, format="PNG", optimize=True)
            finally:
                pg.close()
        finally:
            doc.close()
    return out


def describe(state_dir: Path, path: Path) -> dict[str, Any]:
    """The preview of ``path``: kind, reading text and page count."""
    kind = kind_of(path)
    out: dict[str, Any] = {"kind": kind, "filename": path.name, "rev": _key(path)}
    if kind in {"html", "image", "none"}:
        return out
    text = ""
    try:
        if kind == "text":
            text = path.read_text(encoding="utf-8", errors="replace")
        else:
            from .documents.intake import read_any

            with _group_lock("document_converter"):
                text = read_any(path)
    except Exception as exc:  # noqa: BLE001 — the page view may still work
        out["text_error"] = str(exc)[:200]
    if len(text) > MAX_TEXT_CHARS:
        text = text[:MAX_TEXT_CHARS]
        out["truncated"] = True
    out["text"] = text
    if kind in {"pdf", "docx", "xlsx", "pptx"}:
        try:
            out["pages"] = page_count(state_dir, path)
        except Exception as exc:  # noqa: BLE001
            out["pages"] = 0
            out["pages_error"] = str(exc)[:200]
    return out
