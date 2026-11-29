"""The practice memory on disk: plain files the user can read and edit.

Everything here is best-effort to read: a file that does not parse is skipped
and named in ``problems()``, never an error in a chat turn.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from ..config import Settings, load_settings

KINDS = ("writing", "deck", "research", "sources", "depth", "workflow")
#: Characters of ``profile.md`` that reach a request; the rest is cut.
PROFILE_CHARS = 2400
#: Characters of one lesson body that reach a request.
LESSON_CHARS = 700
#: Home-page limits; the daily run is told the same numbers.
MAX_CARDS, MAX_ATTENTION, MAX_NEWS = 6, 5, 8

_FRONT = re.compile(r"\A---\s*\n(.*?)\n---\s*\n?(.*)\Z", re.S)
_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}$")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class Lesson:
    slug: str
    kind: str
    when: str
    body: str
    evidence: str = ""
    updated: str = ""
    #: A model document for this situation (one the user supplied or approved).
    path: str = ""

    @property
    def text(self) -> str:
        """What a similarity search reads: the situation, then the lesson."""
        return f"{self.when}\n{self.body}"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def parse_lesson(slug: str, raw: str) -> Lesson:
    """``raw`` as a lesson; ``ValueError`` says what is wrong with it."""
    m = _FRONT.match(raw.strip() + "\n")
    if not m:
        raise ValueError("no `---` frontmatter block")
    meta: dict[str, str] = {}
    for line in m.group(1).splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            meta[key.strip().lower()] = value.strip().strip("\"'")
    kind = meta.get("kind", "").lower()
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}")
    when = meta.get("when", "")
    body = m.group(2).strip()
    if not when:
        raise ValueError("`when:` is empty")
    if not body:
        raise ValueError("the lesson has no body")
    return Lesson(
        slug=slug,
        kind=kind,
        when=when,
        body=body[:LESSON_CHARS],
        evidence=meta.get("evidence", ""),
        updated=meta.get("updated", ""),
        path=meta.get("path", ""),
    )


@dataclass
class LearningStore:
    """``state/learning/`` — the workspace the daily run edits."""

    root: Path
    _problems: list[str] = field(default_factory=list)

    @classmethod
    def for_settings(cls, settings: Optional[Settings] = None) -> "LearningStore":
        return cls((settings or load_settings()).state_dir / "learning")

    # --- paths ------------------------------------------------------------
    @property
    def lessons_dir(self) -> Path:
        return self.root / "lessons"

    @property
    def inbox_dir(self) -> Path:
        return self.root / "inbox"

    def ensure(self) -> None:
        for d in (self.root, self.lessons_dir, self.root / "notes", self.inbox_dir):
            d.mkdir(parents=True, exist_ok=True)

    # --- notes ------------------------------------------------------------
    def _read(self, name: str) -> str:
        try:
            return (self.root / name).read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    def profile(self) -> str:
        return self._read("profile.md")[:PROFILE_CHARS]

    def interests(self) -> str:
        return self._read("interests.md")

    def lessons(self) -> list[Lesson]:
        self._problems = []
        out: list[Lesson] = []
        if not self.lessons_dir.is_dir():
            return out
        for path in sorted(self.lessons_dir.glob("*.md")):
            if not _SLUG.match(path.stem):
                self._problems.append(f"lessons/{path.name}: the file name is not a kebab-case slug")
                continue
            try:
                out.append(parse_lesson(path.stem, path.read_text(encoding="utf-8")))
            except (OSError, ValueError) as exc:
                self._problems.append(f"lessons/{path.name}: {exc}")
        return out

    def problems(self) -> list[str]:
        """What the last ``lessons()`` call could not read."""
        return list(self._problems)

    def delete_lesson(self, slug: str) -> bool:
        if not _SLUG.match(slug):
            return False
        path = self.lessons_dir / f"{slug}.md"
        if not path.is_file():
            return False
        path.unlink()
        return True

    # --- home page ----------------------------------------------------------
    def home(self) -> dict[str, Any]:
        try:
            return clean_home(json.loads((self.root / "home.json").read_text(encoding="utf-8")))
        except (OSError, ValueError):
            return {}

    # --- run state ----------------------------------------------------------
    def state(self) -> dict[str, Any]:
        try:
            data = json.loads((self.root / "state.json").read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def save_state(self, **changes: Any) -> dict[str, Any]:
        state = {**self.state(), **changes}
        self.ensure()
        tmp = self.root / "state.json.tmp"
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.root / "state.json")
        return state

    # --- append-only logs -----------------------------------------------------
    def _append(self, name: str, row: dict[str, Any]) -> None:
        try:
            self.ensure()
            with (self.root / name).open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        except OSError:
            pass  # a log line must never fail a turn

    def _rows(self, name: str, since: float = 0.0) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        try:
            with (self.root / name).open(encoding="utf-8") as fh:
                for line in fh:
                    try:
                        row = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(row, dict) and float(row.get("at", 0)) >= since:
                        rows.append(row)
        except OSError:
            pass
        return rows

    def add_feedback(self, chat_id: str, message_id: str, rating: str, note: str) -> None:
        self._append(
            "feedback.jsonl",
            {"at": time.time(), "chat_id": chat_id, "message_id": message_id, "rating": rating, "note": note},
        )

    def feedback_since(self, since: float) -> list[dict[str, Any]]:
        return self._rows("feedback.jsonl", since)

    def log_selection(self, chat_id: Optional[str], slugs: list[str], method: str) -> None:
        self._append("selections.jsonl", {"at": time.time(), "chat_id": chat_id, "slugs": slugs, "method": method})

    def selection_counts(self, days: int = 30) -> dict[str, int]:
        """How often each lesson reached a request in the last ``days``."""
        counts: dict[str, int] = {}
        for row in self._rows("selections.jsonl", time.time() - days * 86400):
            for slug in row.get("slugs") or []:
                counts[slug] = counts.get(slug, 0) + 1
        return counts


def _text(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _http_url(value: Any) -> str:
    url = str(value or "").strip()
    return url if re.match(r"^https?://[^\s<>\"']+$", url) else ""


def clean_home(raw: Any) -> dict[str, Any]:
    """``home.json`` reduced to what the front page renders; ``{}`` if unusable.

    The file is written by a model: every field is coerced, lists are capped,
    and a news item without an http(s) link is dropped rather than shown.
    """
    if not isinstance(raw, dict):
        return {}
    cards = []
    for c in raw.get("cards") or []:
        if isinstance(c, dict) and c.get("title") and c.get("prompt"):
            card = {
                "icon": _text(c.get("icon"), 4) or "•",
                "title": _text(c["title"], 40),
                "sub": _text(c.get("sub"), 80),
                "prompt": str(c["prompt"]).strip()[:1200],
            }
            if c.get("skill"):
                card["skill"] = _text(c["skill"], 60)
            cards.append(card)
    attention = []
    for a in raw.get("attention") or []:
        if isinstance(a, dict) and a.get("title"):
            item = {"title": _text(a["title"], 80), "detail": _text(a.get("detail"), 200)}
            if a.get("prompt"):
                item["prompt"] = str(a["prompt"]).strip()[:1200]
            if a.get("chat_id"):
                item["chat_id"] = _text(a["chat_id"], 64)
            attention.append(item)
    news = []
    for n in raw.get("news") or []:
        if isinstance(n, dict) and n.get("title") and _http_url(n.get("url")):
            news.append(
                {
                    "title": _text(n["title"], 160),
                    "source": _text(n.get("source"), 60),
                    "url": _http_url(n["url"]),
                    "date": _text(n.get("date"), 10),
                    "why": _text(n.get("why"), 200),
                }
            )
    if not (cards or attention or news):
        return {}
    return {
        "date": _text(raw.get("date"), 10),
        "cards": cards[:MAX_CARDS],
        "attention": attention[:MAX_ATTENTION],
        "news_heading": _text(raw.get("news_heading"), 40),
        "news": news[:MAX_NEWS],
    }
