"""``write_page``: a web page the chat publishes and previews (see ``legal_helper.pages``).

The author loop had no tool that writes an .html file — ``write_text_file`` is
a procedure sub-agent's — so asked for a dashboard on the API engines it pasted
the code into the chat. Claude Code writes the page with its own Write tool
(``claude_code.tools.REPLACED_TOOLS``).
"""

from __future__ import annotations

import json
from pathlib import Path

from anthropic import beta_tool

from ..config import current_settings
from ..pages import PAGE_SUFFIXES

MAX_PAGE_BYTES = 8 * 1024 * 1024


def _page_name(filename: str) -> str | None:
    name = Path((filename or "").strip()).name
    if not name or name.startswith(("_", ".")):
        return None
    if Path(name).suffix.lower() not in PAGE_SUFFIXES:
        name = f"{name}.html"
    return name


@beta_tool
def write_page(filename: str, html: str) -> str:
    """Write a web page — a dashboard, an interactive demo, a chart to click through — as one .html file.

    The page is published on this site the moment it is written and opens in
    the chat's preview pane, where the user can also open it in a browser tab
    or download it. Writing the same filename again replaces the page and the
    pane reloads it. Its JavaScript runs for every reader. Make it
    self-contained: styles, scripts and data inline, nothing loaded from
    another site. It runs sandboxed, without localStorage, sessionStorage,
    IndexedDB or cookies; keep its state in memory.

    Args:
        filename: The page's file name, e.g. "风险看板.html" (".html" is added
            when missing; no folders).
        html: The complete HTML document.
    """
    name = _page_name(filename)
    if name is None:
        return json.dumps({"ok": False, "error": f"invalid page filename {filename!r}"}, ensure_ascii=False)
    data = (html or "").encode("utf-8")
    if not data.strip():
        return json.dumps({"ok": False, "error": "html is empty"}, ensure_ascii=False)
    if len(data) > MAX_PAGE_BYTES:
        return json.dumps(
            {"ok": False, "error": f"page is {len(data)} bytes, over the {MAX_PAGE_BYTES}-byte limit"},
            ensure_ascii=False,
        )
    root = current_settings().outputs_dir
    root.mkdir(parents=True, exist_ok=True)
    target = root / name
    replaced = target.exists()
    target.write_bytes(data)
    return json.dumps(
        {"ok": True, "filename": name, "bytes": len(data), "replaced": replaced, "published": True},
        ensure_ascii=False,
    )
