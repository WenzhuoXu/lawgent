"""What happened since the last run, written out for the daily run to read.

``inbox/<date>/`` holds one Markdown file per chat that moved, the feedback
left on answers, a diff for every file the user sent back edited, and how
often each lesson reached a request. The run is given this and its own notes
— not the whole history — so each day works from the new evidence.
"""

from __future__ import annotations

import difflib
import json
import re
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from ..config import Settings
from .store import LearningStore

USER_CHARS = 6000
ANSWER_HEAD, ANSWER_TAIL = 2000, 1000
CONTEXT_TURNS, CONTEXT_CHARS = 2, 600
DIFF_CHARS = 12_000
_DIFF_TEXT_CHARS = 80_000
_DIFFABLE = {".docx", ".doc", ".md", ".txt", ".pptx", ".rtf", ".wps"}
#: Inbox folders older than this many days are removed.
KEEP_DAYS = 14


def _clip(text: str, head: int, tail: int = 0) -> str:
    text = text.strip()
    if len(text) <= head + tail:
        return text
    cut = len(text) - head - tail
    return text[:head] + f"\n…[{cut} characters cut]…\n" + (text[-tail:] if tail else "")


def _connect(settings: Settings) -> Optional[sqlite3.Connection]:
    path = settings.state_dir / "chat_sessions.sqlite3"
    if not path.is_file():
        return None
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def has_history(settings: Settings) -> bool:
    con = _connect(settings)
    if con is None:
        return False
    try:
        return con.execute("select 1 from messages limit 1").fetchone() is not None
    except sqlite3.Error:
        return False
    finally:
        con.close()


def _meta(raw: str) -> dict[str, Any]:
    try:
        data = json.loads(raw or "{}")
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}


def _stem(name: str) -> str:
    stem = Path(name).stem.lower()
    return re.sub(r"(_v\d+|\(\d+\)|（\d+）|[-_ ]?(修改|修订|改|final|终稿|定稿|edited|rev\d*))+$", "", stem)


def _read_text(path: Path) -> str:
    from ..documents.intake import read_any

    try:
        return read_any(path)[:_DIFF_TEXT_CHARS]
    except Exception:  # noqa: BLE001 — an unreadable file is simply not compared
        return ""


def _lines(text: str) -> list[str]:
    """Lines to compare: the words, without the reader's Markdown marks and
    notices, so a heading that became bold is not reported as a rewrite."""
    out = []
    for line in text.splitlines():
        line = re.sub(r"[#*]+", "", line).strip()
        if line and not line.startswith("[Tracked changes:"):
            out.append(line)
    return out


def edit_diff(upload: Path, generated: list[tuple[str, Path]]) -> Optional[tuple[str, str]]:
    """``(generated file name, unified diff)`` when ``upload`` is an edited
    copy of a file the helper wrote; ``None`` when it is not.

    Names narrow the candidates, the text decides: a different document that
    happens to share a name is not a correction.
    """
    if upload.suffix.lower() not in _DIFFABLE or not upload.is_file():
        return None
    stem = _stem(upload.name)
    named = sorted(
        ((difflib.SequenceMatcher(None, stem, _stem(name)).ratio(), name, path) for name, path in generated
         if path.suffix.lower() == upload.suffix.lower()),
        reverse=True,
    )
    theirs = ""
    for score, name, path in named[:3]:
        if score < 0.6 or not path.is_file():
            break
        theirs = theirs or _read_text(upload)
        ours = _read_text(path)
        if not theirs or not ours or theirs == ours:
            continue
        if difflib.SequenceMatcher(None, ours, theirs, autojunk=True).quick_ratio() < 0.5:
            continue
        diff = "\n".join(
            difflib.unified_diff(_lines(ours), _lines(theirs), "as delivered", "as the user sent it back", n=1, lineterm="")
        )
        if diff:
            return name, _clip(diff, DIFF_CHARS)
    return None


def export_delta(settings: Settings, store: LearningStore, date: str) -> dict[str, Any]:
    """Write ``inbox/<date>/`` and return ``{dir, chats, feedback, edits, upto}``.

    ``upto`` is the newest message exported (the next run starts after it), or
    the previous mark when nothing moved.
    """
    store.ensure()
    state = store.state()
    since = str(state.get("upto") or "")
    out = store.inbox_dir / date
    if out.exists():
        shutil.rmtree(out)
    (out / "chats").mkdir(parents=True)
    summary: dict[str, Any] = {"dir": str(out), "chats": 0, "feedback": 0, "edits": 0, "upto": since}
    index = [f"# What happened since {since or 'the beginning'}", ""]

    con = _connect(settings)
    if con is not None:
        try:
            _export_chats(con, out, since, summary, index)
        except sqlite3.Error as exc:
            index.append(f"(The chat history could not be read: {exc})")
        finally:
            con.close()

    last_at = _epoch(state.get("last_run"))
    rows = store.feedback_since(last_at)
    if rows:
        summary["feedback"] = len(rows)
        lines = ["# Feedback the user left on answers", ""]
        for row in rows:
            mark = "👍" if row.get("rating") == "up" else "👎"
            lines.append(
                f"- {mark} chat `{row.get('chat_id')}` message `{row.get('message_id')}`"
                + (f" — “{row.get('note')}”" if row.get("note") else "")
            )
        (out / "feedback.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
        index.append(f"- `feedback.md` — {len(rows)} rating(s) left on answers; the chat files show what was rated")

    counts = store.selection_counts()
    lessons = store.lessons()
    stats = ["# Lessons: how often each reached a request in the last 30 days", ""]
    stats += [f"- {counts.get(l.slug, 0):>4}  {l.slug}  [{l.kind}]" for l in sorted(lessons, key=lambda l: -counts.get(l.slug, 0))]
    if store.problems():
        stats += ["", "## Files that do not parse (fix or delete them)", ""] + [f"- {p}" for p in store.problems()]
    (out / "stats.md").write_text("\n".join(stats) + "\n", encoding="utf-8")
    index.append("- `stats.md` — how often each lesson was selected; files that do not parse")
    if summary["chats"] == 0:
        index.insert(2, "No chat moved since the last run.")
    (out / "index.md").write_text("\n".join(index) + "\n", encoding="utf-8")
    _prune(store.inbox_dir)
    return summary


def _export_chats(con: sqlite3.Connection, out: Path, since: str, summary: dict[str, Any], index: list[str]) -> None:
    chats = con.execute(
        "select c.id, c.title, c.settings_json, max(m.created_at) as last from chats c "
        "join messages m on m.chat_id = c.id where m.created_at > ? group by c.id order by last",
        (since,),
    ).fetchall()
    generated = [
        (r["filename"], Path(r["path"]))
        for r in con.execute("select filename, path from artifacts where origin = 'generated' order by created_at desc")
    ]
    for chat in chats:
        msgs = con.execute(
            "select id, role, content, metadata_json, created_at from messages where chat_id = ? order by created_at",
            (chat["id"],),
        ).fetchall()
        new_from = next((i for i, m in enumerate(msgs) if m["created_at"] > since), len(msgs))
        lines = [f"# {chat['title']}", "", f"chat id: `{chat['id']}`", ""]
        if new_from:
            lines += [f"## Earlier in this chat ({new_from} messages; the last few, shortened)", ""]
            for m in msgs[max(0, new_from - 2 * CONTEXT_TURNS):new_from]:
                lines += [f"**{m['role']}**: {_clip(m['content'], CONTEXT_CHARS)}", ""]
        lines += ["## New since the last run", ""]
        for m in msgs[new_from:]:
            meta = _meta(m["metadata_json"])
            if m["role"] == "user":
                lines += [f"### User · {m['created_at'][:16]}", "", _clip(m["content"], USER_CHARS), ""]
                for raw in meta.get("attachments") or []:
                    path = Path(str(raw))
                    lines.append(f"- attached: `{path.name}`")
                    found = edit_diff(path, generated)
                    if found:
                        summary["edits"] += 1
                        name = f"{summary['edits']:02d}-{re.sub(r'[^0-9A-Za-z_.-]+', '_', path.stem)[:40]}.diff"
                        (out / "edits").mkdir(exist_ok=True)
                        (out / "edits" / name).write_text(found[1] + "\n", encoding="utf-8")
                        lines.append(
                            f"  - this is an edited copy of `{found[0]}`, which the helper wrote: "
                            f"`edits/{name}` shows what the user changed"
                        )
                lines.append("")
            else:
                model = meta.get("model") or ""
                lines += [
                    f"### Assistant{' · ' + model if model else ''} · message `{m['id']}`",
                    "",
                    _clip(m["content"], ANSWER_HEAD, ANSWER_TAIL),
                    "",
                ]
            summary["upto"] = max(summary["upto"], m["created_at"])
        files = con.execute(
            "select filename, path from artifacts where chat_id = ? and origin = 'generated' and created_at > ? order by created_at",
            (chat["id"], since),
        ).fetchall()
        if files:
            lines += ["## Files delivered", ""] + [f"- `{f['filename']}` — {f['path']}" for f in files] + [""]
        (out / "chats" / f"{chat['id']}.md").write_text("\n".join(lines), encoding="utf-8")
        summary["chats"] += 1
        index.append(f"- `chats/{chat['id']}.md` — {chat['title']} ({len(msgs) - new_from} new message(s))")
    if summary["edits"]:
        index.append(f"- `edits/` — {summary['edits']} file(s) the user sent back edited: the strongest evidence of how they want a document written")


def _epoch(stamp: Any) -> float:
    try:
        return datetime.fromisoformat(str(stamp)).timestamp()
    except (TypeError, ValueError):
        return 0.0


def _prune(inbox: Path) -> None:
    now = datetime.now(timezone.utc).date()
    for d in inbox.iterdir():
        try:
            age = (now - datetime.strptime(d.name, "%Y-%m-%d").date()).days
        except ValueError:
            continue
        if age > KEEP_DAYS:
            shutil.rmtree(d, ignore_errors=True)
