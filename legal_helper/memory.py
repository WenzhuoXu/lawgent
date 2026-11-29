"""Chat title and rolling-memory helpers.

The rolling summary used to be maintained by **rewrite**: hand the model the
previous summary plus the recent transcript and keep whatever came back. That
is the pattern ACE (Agentic Context Engineering, ICLR 2026) names *context
collapse* — each rewrite silently erodes detail, so a long chat's early facts
decay pass by pass even though the summary never looks wrong.

This module maintains it by **delta** instead. The model is asked only for what
changed, as ``+ SECTION | text`` / ``- SECTION | text`` lines against a
sectioned document; a deterministic merge applies them. Bullets accumulate and
are dropped only when the model says so or a section hits its cap — so loss is
bounded and explicit rather than emergent. If a delta will not parse, the
previous summary is kept as it was, so a bad model turn degrades rather than
breaks.

Deltas alone only grow, though. Measured 2026-11-15: in an 86-message chat the
Goals section was fourteen "用户要求…" lines in the order asked — requests the
user had since replaced among them — and the summary sat 77 characters under
its cap, past which the tail was cut, and the tail is Open, then Artifacts:
the current state went first. So, as Hindsight consolidates facts into
observations (vectorize-io/hindsight), the summary is **rebuilt** every
``REBUILD_EVERY_MESSAGES`` messages — from the transcript, the lossless record,
never from the previous summary, so the ACE failure above cannot happen. And
past its cap the summary sheds the oldest bullets of its history sections
(Goals, Facts, Conclusions — the largest first) instead of its tail.
"""

from __future__ import annotations

import re
from typing import Iterable

from .chat_models import ChatMessage
from .config import Settings
from .providers import build_provider


# Stable section keys. The rolling summary is internal context, never shown to
# the user, so the headers stay ASCII while bullet text keeps whatever language
# the conversation uses (CLAUDE.md language rule).
SUMMARY_SECTIONS: tuple[str, ...] = (
    "Goals",
    "Facts",
    "Conclusions",
    "Artifacts",
    "Open",
)
_DEFAULT_SECTION = "Facts"
_MAX_BULLETS_PER_SECTION = 40
_MAX_SUMMARY_CHARS = 12_000
#: Sections that record what happened; past the cap they give up their oldest
#: bullets before Artifacts and Open, which are the chat's current state.
_HISTORY_SECTIONS = ("Goals", "Facts", "Conclusions")
#: A rebuild from the transcript after this many messages since the last one.
REBUILD_EVERY_MESSAGES = 12
#: The transcript a rebuild reads, newest first, in estimated tokens.
_REBUILD_TRANSCRIPT_TOKENS = 150_000
_REBUILD_MESSAGE_CHARS = 8_000

_SECTION_RE = re.compile(r"^##\s+(.+?)\s*$")
_BULLET_RE = re.compile(r"^[-*]\s+(.*\S)\s*$")
_DELTA_RE = re.compile(r"^\s*([+-])\s*([A-Za-z]+)\s*\|\s*(.+\S)\s*$")


def _norm(text: str) -> str:
    return " ".join(text.split()).casefold()


def _canonical_section(name: str) -> str:
    target = name.strip().casefold()
    for section in SUMMARY_SECTIONS:
        if section.casefold() == target:
            return section
    return _DEFAULT_SECTION


def parse_summary(text: str) -> dict[str, list[str]]:
    """Parse a rendered summary back into ``{section: [bullets]}``.

    Free-form text that predates the sectioned format (or came from the
    fallback path) lands in ``Facts`` so nothing is lost on the first upgrade.
    Inside a section, an indented line (a nested list) or a line of prose
    belongs to the bullet above it and is kept with it: until 2026-11-15 they
    were dropped, so "写作要求：" survived and the requirements under it did not.
    """
    sections: dict[str, list[str]] = {s: [] for s in SUMMARY_SECTIONS}
    current: str | None = None
    loose: list[str] = []
    for line in (text or "").splitlines():
        header = _SECTION_RE.match(line)
        if header:
            current = _canonical_section(header.group(1))
            continue
        stripped = line.strip()
        if not stripped:
            continue
        bucket = sections[current] if current else loose
        bullet = _BULLET_RE.match(line)
        if bullet:
            bucket.append(bullet.group(1))
        elif current is None:
            loose.append(stripped)
        elif bucket:
            bucket[-1] += "\n" + line.rstrip()
        else:
            bucket.append(stripped)
    for item in loose:
        if item not in sections[_DEFAULT_SECTION]:
            sections[_DEFAULT_SECTION].append(item)
    return sections


def _render(sections: dict[str, list[str]]) -> str:
    parts: list[str] = []
    for name in SUMMARY_SECTIONS:
        bullets = sections.get(name) or []
        if not bullets:
            continue
        parts.append(f"## {name}")
        parts.extend(f"- {b}" for b in bullets)
    return "\n".join(parts)


def fit_summary(sections: dict[str, list[str]], limit: int = _MAX_SUMMARY_CHARS) -> dict[str, list[str]]:
    """Bring a summary under ``limit`` by dropping whole bullets, oldest first:
    from the largest history section, then Artifacts, then Open."""
    out = {name: list(sections.get(name) or []) for name in SUMMARY_SECTIONS}
    size = len(_render(out))
    while size > limit:
        history = [n for n in _HISTORY_SECTIONS if out[n]]
        if history:
            name = max(history, key=lambda n: sum(len(b) for b in out[n]))
        else:
            name = next((n for n in ("Artifacts", "Open") if out[n]), None)
            if name is None:
                break
        out[name].pop(0)
        size = len(_render(out))
    return out


def render_summary(sections: dict[str, list[str]]) -> str:
    """Render ``{section: [bullets]}`` back to markdown, empty sections omitted,
    within the cap (`fit_summary`): a bullet is dropped whole, never cut."""
    text = _render(fit_summary(sections))
    return text[:_MAX_SUMMARY_CHARS]  # only a single bullet longer than the cap reaches this


def parse_delta(raw: str) -> list[tuple[str, str, str]]:
    """Parse ``+ Section | text`` / ``- Section | text`` lines into operations."""
    ops: list[tuple[str, str, str]] = []
    for line in (raw or "").splitlines():
        m = _DELTA_RE.match(line)
        if not m:
            continue
        op, section, body = m.group(1), _canonical_section(m.group(2)), m.group(3).strip()
        if body:
            ops.append((op, section, body))
    return ops


def apply_delta(sections: dict[str, list[str]], ops: Iterable[tuple[str, str, str]]) -> dict[str, list[str]]:
    """Apply delta operations to a parsed summary.

    ``+`` appends unless a near-duplicate already exists; ``-`` removes bullets
    whose text starts with the given prefix. Per-section caps evict oldest-first
    — the only implicit loss, and it is bounded and visible here rather than
    delegated to whatever the model chose to retain.
    """
    out = {name: list(sections.get(name) or []) for name in SUMMARY_SECTIONS}
    for op, section, body in ops:
        bucket = out.setdefault(section, [])
        if op == "+":
            if not any(_norm(b) == _norm(body) for b in bucket):
                bucket.append(body)
        else:
            prefix = _norm(body)
            out[section] = [b for b in bucket if not _norm(b).startswith(prefix)]
    for name, bullets in out.items():
        if len(bullets) > _MAX_BULLETS_PER_SECTION:
            out[name] = bullets[-_MAX_BULLETS_PER_SECTION:]
    return out


# Room for adaptive thinking ahead of a ten-token title: thinking counts toward
# max_tokens on Anthropic even when its text is not shown.
_TITLE_MAX_TOKENS = 1_024


def _cheap_title_settings(settings: Settings) -> Settings:
    """The "title" role (config.DEFAULT_ROLE_PROFILES): no reasoning needed."""
    role_settings, _fast = settings.for_role("title")
    return role_settings.model_copy(
        update={"max_tokens": min(settings.max_tokens, _TITLE_MAX_TOKENS)}
    )


def _cheap_summary_settings(settings: Settings) -> Settings:
    """The "summariser" role: a delta summary needs a little reasoning."""
    return settings.for_role("summariser")[0]


def _clean_title(raw: str) -> str:
    title = " ".join(raw.strip().split())
    title = title.strip("\"'`“”‘’")
    for prefix in ("Title:", "Chat title:"):
        if title.lower().startswith(prefix.lower()):
            title = title[len(prefix) :].strip()
    title = title.splitlines()[0].strip("\"'`“”‘’ ")
    if not title:
        return "New chat"
    return title[:60].rstrip(" .,-:;")


def summarize_title_with_fast_model(settings: Settings, messages: list[ChatMessage]) -> str:
    """Best-effort cheap title generation; keeps the title untouched on provider failure."""
    try:
        provider = build_provider(_cheap_title_settings(settings), fast=True)
        transcript = "\n\n".join(f"{m.role}: {m.content[:1200]}" for m in messages[-6:] if m.content.strip())
        if not transcript.strip():
            return "New chat"
        prompt = (
            "Create a concise, editable chat title for this conversation. "
            "Use 3 to 8 words, preserve the user's language when practical, "
            "and return only the title without quotes or punctuation.\n\n"
            f"Conversation:\n{transcript}"
        )
        result = provider.run(
            system="You write short chat titles. Return only one title.",
            messages=[{"role": "user", "content": prompt}],
            tools=[],
            max_iterations=1,
        )
        return _clean_title(result.text)
    except Exception:
        return "New chat"


def fallback_summary(messages: Iterable[ChatMessage], previous: str = "") -> str:
    facts: list[str] = []
    if previous.strip():
        facts.append(previous.strip())
    for msg in list(messages)[-8:]:
        content = " ".join(msg.content.split())
        if not content:
            continue
        facts.append(f"{msg.role}: {content[:500]}")
    joined = "\n".join(facts)
    return joined[-4000:]


_DELTA_SYSTEM = (
    "You maintain a legal assistant's rolling memory as an append-only playbook. "
    "You emit only deltas — never a rewritten summary."
)


def _delta_prompt(previous: str, transcript: str) -> str:
    sections = ", ".join(SUMMARY_SECTIONS)
    return (
        "Below is a legal chat's memory playbook and the newest part of the "
        "transcript. Emit ONLY the changes, one per line, in exactly this form:\n"
        "  + Section | new fact to remember\n"
        "  - Section | start of an existing bullet that is now wrong or resolved\n"
        f"Valid sections: {sections}. Goals = what the user wants; Facts = case "
        "facts, parties, dates, jurisdictions; Conclusions = legal conclusions "
        "already reached; Artifacts = documents requested or produced; Open = "
        "unresolved follow-ups.\n"
        "Rules: do not restate bullets that are already correct — they are kept "
        "automatically. Do not add new legal analysis. Write bullet text in "
        "whichever language best preserves fidelity (follow the transcript), and "
        "keep Chinese legal terms and citations exactly as written. If nothing "
        "changed, output nothing.\n\n"
        f"Current playbook:\n{previous or '(empty)'}\n\nRecent transcript:\n{transcript}"
    )


def summarize_with_fast_model(settings: Settings, messages: list[ChatMessage], previous: str = "") -> str:
    """Roll the memory forward by delta; fall back locally on any provider issue.

    Returns the merged playbook. The previous summary is *always* the base, so a
    model turn that produces nothing usable leaves prior detail intact instead of
    replacing it with a lossier paraphrase.
    """
    sections = parse_summary(previous)
    try:
        provider = build_provider(_cheap_summary_settings(settings), fast=True)
        transcript = "\n\n".join(f"{m.role}: {m.content[:2000]}" for m in messages[-12:])
        result = provider.run(
            system=_DELTA_SYSTEM,
            messages=[{"role": "user", "content": _delta_prompt(previous, transcript)}],
            tools=[],
            max_iterations=1,
        )
        ops = parse_delta(result.text)
        if ops:
            return render_summary(apply_delta(sections, ops))
        # No parseable delta. If the playbook already holds content, keeping it
        # verbatim beats replacing it with an unparsed blob.
        if any(sections.values()):
            return render_summary(sections)
        if result.text.strip():
            return result.text.strip()[:6000]
    except Exception:
        pass
    return fallback_summary(messages, previous)


# --- rebuild from the transcript ----------------------------------------------------

_REBUILD_SYSTEM = (
    "You write the memory a legal assistant keeps of one chat. A fresh session that has not seen the "
    "chat reads it and must be able to carry on as if it had followed every turn."
)


def rebuild_due(total_messages: int, rebuilt_at: int) -> bool:
    """Whether the transcript has moved on enough since the last rebuild."""
    return total_messages - rebuilt_at >= REBUILD_EVERY_MESSAGES


def _rebuild_transcript(messages: list[ChatMessage]) -> tuple[str, int]:
    """The transcript, newest first into the budget, oldest first in the text.
    Returns it and how many of the oldest messages did not fit."""
    from .context import estimate_tokens

    kept: list[str] = []
    used = 0
    for m in reversed(messages):
        content = m.content.strip()
        if not content:
            continue
        if len(content) > _REBUILD_MESSAGE_CHARS:
            half = _REBUILD_MESSAGE_CHARS // 2
            content = f"{content[:half]}\n[… {len(content) - _REBUILD_MESSAGE_CHARS} characters left out …]\n{content[-half:]}"
        block = f"[{m.created_at[:16]}] {m.role}:\n{content}"
        cost = estimate_tokens(block)
        if kept and used + cost > _REBUILD_TRANSCRIPT_TOKENS:
            break
        kept.append(block)
        used += cost
    left_out = sum(1 for m in messages if m.content.strip()) - len(kept)
    return "\n\n".join(reversed(kept)), left_out


def _rebuild_prompt(transcript: str, left_out: int, previous: str) -> str:
    sections = ", ".join(SUMMARY_SECTIONS)
    earlier = ""
    if left_out:
        earlier = (
            f"The {left_out} oldest messages did not fit. The memory as it stood is below for them; trust the "
            "transcript wherever the two differ.\n\n"
            f"Memory as it stood:\n{previous or '(empty)'}\n\n"
        )
    return (
        "Write the memory of this chat as it stands now, from the transcript below, in these sections:\n"
        f"{sections}.\n"
        "Goals = what the user wants now. Where a later request replaced or narrowed an earlier one, keep "
        "the request as it now stands, not the history of it; keep the user's standing preferences about "
        "form and approach. Facts = case facts, parties, dates, jurisdictions, figures, as now settled. "
        "Conclusions = legal conclusions reached and still held. Artifacts = each document as it now "
        "stands: its latest version, its file name or path, what it contains. Open = what is still "
        "unresolved or waiting on someone.\n"
        "Write each section as Markdown: a line '## Section', then one '- ' bullet per item. Keep Chinese "
        "legal terms, citations, case numbers, file names and figures exactly as written; write in the "
        "chat's own language. Leave out what no longer matters for carrying on. Add no legal analysis of "
        f"your own. At most {_MAX_SUMMARY_CHARS} characters in all.\n\n"
        f"{earlier}Transcript:\n{transcript}"
    )


def rebuild_summary(settings: Settings, messages: list[ChatMessage], previous: str = "") -> str | None:
    """Rebuild the summary from the transcript. None when the model's answer
    holds no section, so the caller keeps what it had."""
    transcript, left_out = _rebuild_transcript(messages)
    if not transcript:
        return None
    role_settings, fast = settings.for_role("memory_rebuild")
    provider = build_provider(role_settings, fast=fast)
    result = provider.run(
        system=_REBUILD_SYSTEM,
        messages=[{"role": "user", "content": _rebuild_prompt(transcript, left_out, previous)}],
        tools=[],
        max_iterations=1,
    )
    text = result.text or ""
    if not any(_SECTION_RE.match(line) for line in text.splitlines()):
        return None
    sections = parse_summary(text)
    if not any(sections.values()):
        return None
    return render_summary(sections)
