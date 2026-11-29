"""Idle compaction for chats on provider ``claude_code``.

Claude Code compacts a long conversation while the session sits idle, just
before its prompt cache expires (at 90% of the one-hour TTL, for a context of
200K tokens or more): the summary is written while the context is still a
cheap cache read, and the next turn after a long break re-sends the summary
instead of the whole context. That timer lives in the CLI process, and the
harness stops the CLI when a turn ends, so it never fired here.

Measured 2026-11-01..17 (211 turns): the 30 turns that resumed a session more
than an hour after the previous one re-cached ~298K tokens each — 14% of the
turns, 37% of the API-equivalent spend. Replayed against those turns, this
timer at 200K would have compacted 19 sessions, 15 of which were resumed later,
for ~$6 of compaction against ~$50 of re-caching avoided.

The harness keeps the same timer per chat. A turn that ends with a large
context on a one-hour cache arms it; any new turn in the chat claims the chat
first, which cancels a pending timer and stops a compaction in progress, so a
session is never driven by two CLIs at once. A restart drops pending timers:
the next turn then simply re-sends the context, as before.
"""

from __future__ import annotations

import contextvars
import logging
import os
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

_log = logging.getLogger(__name__)

#: Claude Code's own constants (CLI 2.1.321): fire at this fraction of the
#: cache lifetime after the last request, and only above this context size.
CACHE_TTL_S = 3600.0
FIRE_AT_FRACTION = 0.9
DEFAULT_MIN_TOKENS = 200_000
FLOOR_MIN_TOKENS = 100_000
#: How long a new turn waits for a stopped compaction's CLI to exit.
CLAIM_WAIT_S = 20.0

#: What the summary must keep for legal work, appended to Claude Code's own
#: compaction instructions. A later turn sees only the summary.
COMPACT_INSTRUCTIONS = (
    "This is a legal assistant's chat. Keep, verbatim where short: every requirement, correction "
    "and preference the user stated; each delivered or uploaded file with its exact file name, "
    "which version is current and what changed between versions; every legal source relied on "
    "with its pinpoint, whether it was verified against the official text, and the exact wording "
    "of any provision quoted; conclusions reached and positions the user accepted or rejected; "
    "open questions and the next step the user expects."
)


def min_tokens(settings: Any) -> int:
    """The context size below which a session is left alone; 0 = never compact."""
    raw = os.getenv("LEGAL_HELPER_IDLE_COMPACT_MIN_TOKENS")
    value = getattr(settings, "claude_code_idle_compact_min_tokens", DEFAULT_MIN_TOKENS)
    if raw is not None:
        try:
            value = int(raw)
        except ValueError:
            pass
    if value <= 0:
        return 0
    return max(FLOOR_MIN_TOKENS, int(value))


@dataclass
class _Slot:
    generation: int = 0
    timer: Optional[threading.Timer] = None
    #: Set while a compaction runs; setting it stops the CLI.
    stop: Optional[threading.Event] = None
    done: threading.Event = field(default_factory=threading.Event)


_LOCK = threading.Lock()
_SLOTS: dict[str, _Slot] = {}


def arm(
    chat_id: Optional[str],
    *,
    session_id: Optional[str],
    context_tokens: int,
    cache_ttl: Optional[str],
    rate_limit_status: Optional[str],
    settings: Any,
    compact: Callable[[str, threading.Event], dict[str, Any]],
    on_result: Optional[Callable[[dict[str, Any]], None]] = None,
    delay_s: Optional[float] = None,
) -> Optional[str]:
    """Schedule an idle compaction for ``session_id``; return why not, or None.

    ``compact(session_id, stop)`` runs the compaction (a resumed session sent
    ``/compact``); it is called in a copy of the caller's context, so it sees
    the turn's settings, event sink and usage attribution.
    """
    if not chat_id or not session_id:
        return "no_session"
    floor = min_tokens(settings)
    if floor == 0:
        return "off"
    if context_tokens < floor:
        return "small"
    if cache_ttl != "1h":
        # A five-minute cache has expired long before the timer fires; the
        # compaction would pay for the whole context, as the next turn would.
        return "not_one_hour"
    if rate_limit_status not in (None, "allowed"):
        return "near_limit"
    ctx = contextvars.copy_context()
    delay = CACHE_TTL_S * FIRE_AT_FRACTION if delay_s is None else delay_s
    with _LOCK:
        slot = _SLOTS.setdefault(chat_id, _Slot())
        _cancel_timer(slot)
        slot.generation += 1
        generation = slot.generation
        timer = threading.Timer(delay, lambda: ctx.run(_fire, chat_id, generation, session_id, compact, on_result))
        timer.daemon = True
        timer.name = f"idle-compact-{chat_id[:8]}"
        slot.timer = timer
        timer.start()
    return None


def claim(chat_id: Optional[str], *, wait_s: float = CLAIM_WAIT_S) -> bool:
    """Take the chat for a new turn: cancel a pending timer, stop a running
    compaction and wait for its CLI to exit. True if a compaction was stopped."""
    if not chat_id:
        return False
    with _LOCK:
        slot = _SLOTS.get(chat_id)
        if slot is None:
            return False
        slot.generation += 1
        _cancel_timer(slot)
        running = slot.stop
        if running is not None:
            running.set()
        done = slot.done
    if running is None:
        return False
    if not done.wait(wait_s):
        _log.warning("idle compaction for chat %s did not stop within %.0fs", chat_id, wait_s)
    return True


def pending(chat_id: str) -> bool:
    """True while a timer is armed or a compaction runs for this chat."""
    with _LOCK:
        slot = _SLOTS.get(chat_id)
        return slot is not None and (slot.timer is not None or slot.stop is not None)


def _cancel_timer(slot: _Slot) -> None:
    if slot.timer is not None:
        slot.timer.cancel()
        slot.timer = None


def _fire(
    chat_id: str,
    generation: int,
    session_id: str,
    compact: Callable[[str, threading.Event], dict[str, Any]],
    on_result: Optional[Callable[[dict[str, Any]], None]],
) -> None:
    stop = threading.Event()
    with _LOCK:
        slot = _SLOTS.get(chat_id)
        if slot is None or slot.generation != generation:
            return  # a turn claimed the chat after the timer was armed
        slot.timer = None
        slot.stop = stop
        slot.done = threading.Event()
        done = slot.done
    started = time.monotonic()
    result: dict[str, Any]
    try:
        result = dict(compact(session_id, stop) or {})
    except Exception as exc:  # noqa: BLE001 — best-effort bookkeeping, never a turn's error
        _log.exception("idle compaction failed for chat %s", chat_id)
        result = {"outcome": "failed", "error": str(exc)[:300]}
    result.setdefault("outcome", "stopped" if stop.is_set() else "compacted")
    result["session_id"] = result.get("session_id") or session_id
    result["seconds"] = round(time.monotonic() - started, 1)
    with _LOCK:
        if slot.stop is stop:
            slot.stop = None
        if slot.timer is None and slot.stop is None:
            _SLOTS.pop(chat_id, None)
    done.set()
    if on_result is not None:
        try:
            on_result(result)
        except Exception:  # noqa: BLE001
            _log.exception("idle compaction result handler failed for chat %s", chat_id)
