"""Web pages the author writes are published on this site, not downloaded.

A dashboard handed over as an .html download ran or failed on the reader's
machine: on 2026-11-19 a risk dashboard's buttons did nothing on a company PC
that blocks scripts in local files, and four turns went to browser modes and a
script-free copy. The same file served from this site over HTTPS runs wherever
the chat itself runs — the chat UI is a script too.

A page is any ``.html`` / ``.htm`` deliverable (a file in the chat's folder,
outside ``_`` / ``.`` directories). It is served at
``/view/<chat_id>/<path>`` with a sandbox CSP and no ``allow-same-origin``, so
its scripts run in an opaque origin: a page the model wrote — from documents
it was given, which may carry injected text — cannot read the chat API under
the viewer's Cloudflare Access cookie. The price is the one Claude's own
artifacts pay: no localStorage, sessionStorage, IndexedDB or cookies.

``PageWatch`` reports a page as soon as a tool call wrote it, so the preview
pane opens and refreshes while the turn is still running.
"""

from __future__ import annotations

import mimetypes
import os
import threading
from pathlib import Path
from typing import Iterator, Optional
from urllib.parse import quote

PAGE_SUFFIXES = frozenset({".html", ".htm"})
VIEW_PREFIX = "/view"

#: What a page may do. Not `allow-same-origin`: see the module docstring.
SANDBOX_FLAGS = (
    "allow-scripts allow-forms allow-modals allow-popups "
    "allow-popups-to-escape-sandbox allow-downloads"
)


def is_page(path: str | Path) -> bool:
    return Path(path).suffix.lower() in PAGE_SUFFIXES


def _hidden(part: str) -> bool:
    return part.startswith(("_", "."))


def view_url(chat_id: str, rel: str | Path) -> str:
    """The page's address on this site, each path segment URL-encoded."""
    parts = Path(rel).parts
    return f"{VIEW_PREFIX}/{quote(chat_id)}/" + "/".join(quote(p) for p in parts)


def view_url_for(chat_id: str, root: Path, path: str | Path) -> Optional[str]:
    """``view_url`` for a page file under ``root``; None for anything else."""
    if not is_page(path):
        return None
    try:
        rel = Path(path).resolve().relative_to(root.resolve())
    except (OSError, ValueError):
        return None
    if any(_hidden(p) for p in rel.parts):
        return None
    return view_url(chat_id, rel)


def resolve_view_path(root: Path, rel: str) -> Optional[Path]:
    """The deliverable ``rel`` names under ``root``, or None.

    Working folders (``_work/``, a deck's project) and dot-files are not
    deliverables and are never served; nor is anything resolving outside
    ``root``, a symlink included.
    """
    parts = Path(rel).parts
    if not parts or any(_hidden(p) or p in {"..", "/"} for p in parts):
        return None
    try:
        base = root.resolve()
        target = (base / Path(*parts)).resolve()
        target.relative_to(base)
    except (OSError, ValueError):
        return None
    return target if target.is_file() else None


def view_headers(path: Path) -> dict[str, str]:
    return {
        # Sandboxed even when opened in a tab of its own, not only in the
        # preview iframe; framed by this site alone.
        "Content-Security-Policy": f"sandbox {SANDBOX_FLAGS}; frame-ancestors 'self'",
        # A revision is written over the same name: a refresh shows it.
        # `no-transform` keeps Cloudflare's Rocket Loader (on for this zone)
        # and email obfuscation off the page: Rocket Loader rewrites every
        # inline <script> to load through its own script.
        "Cache-Control": "no-store, no-transform",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
    }


def media_type_for(path: Path) -> str:
    if is_page(path):
        return "text/html; charset=utf-8"
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def page_files(root: Path) -> Iterator[Path]:
    """Every page under ``root``, skipping ``_`` / ``.`` folders without entering them.

    Runs after every tool call of a turn, while a deck's project folder under
    ``_work/`` may hold thousands of files, so hidden folders are pruned
    rather than walked and filtered.
    """
    if not root.is_dir():
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not _hidden(d)]
        for name in filenames:
            if not _hidden(name) and is_page(name):
                yield Path(dirpath) / name


def _stamp(path: Path) -> Optional[tuple[int, int]]:
    try:
        st = path.stat()
    except OSError:
        return None
    return st.st_mtime_ns, st.st_size


class PageWatch:
    """The pages a turn has written or rewritten since it started.

    Called from the event sink, which tool worker threads share, hence the lock.
    """

    def __init__(self, root: Path, chat_id: str) -> None:
        self.root = root
        self.chat_id = chat_id
        self._lock = threading.Lock()
        self._stamps = {p: _stamp(p) for p in page_files(root)}

    def changed(self) -> list[dict[str, str]]:
        out: list[dict[str, str]] = []
        with self._lock:
            for path in page_files(self.root):
                stamp = _stamp(path)
                if stamp is None or self._stamps.get(path) == stamp:
                    continue
                self._stamps[path] = stamp
                url = view_url_for(self.chat_id, self.root, path)
                if url is None:
                    continue
                out.append(
                    {
                        "filename": path.name,
                        "path": str(path.relative_to(self.root)),
                        "view_url": url,
                        "rev": str(stamp[0]),
                    }
                )
        return out
