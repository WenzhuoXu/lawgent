"""Messages the user sends while a turn is running.

The UI queues a message typed during a turn and posts it here. It reaches the
author at the next tool boundary — after a round of tool results, before the
model decides what to do next — on every engine:

- ``claude_code``: a ``PostToolUse`` hook returns it as ``additionalContext``
  (main thread only; a sub-agent's tool calls carry ``agent_id``).
- OpenAI / Anthropic: the provider appends it to the round's tool results
  (``take_for_author``), only in the author's own loop, never a specialist's.

A message that finds no further tool boundary — the author is already writing
its answer — is left pending; the turn's end returns it (``end``), and the UI
sends it as the next message. Nothing typed is ever dropped.
"""

from __future__ import annotations

import threading
from typing import Any, Optional

from .logging_setup import agent_name_var, log_workflow_event, task_id_var

_lock = threading.Lock()
_running: dict[str, str] = {}
_pending: dict[str, list[str]] = {}

PREFIX = (
    "The user sent this while you were working. Take it into account from "
    "here on; it does not replace the original request unless it says so:\n\n"
)


def begin(chat_id: Optional[str], run_id: str) -> None:
    if not chat_id:
        return
    with _lock:
        _running[chat_id] = run_id
        _pending.pop(chat_id, None)


def end(chat_id: Optional[str], run_id: str) -> list[str]:
    """Close the turn; return what was never delivered.

    Keyed by run, so a late cleanup of the previous turn cannot close the
    next one, which the UI may already have started with those messages."""
    if not chat_id:
        return []
    with _lock:
        if _running.get(chat_id) != run_id:
            return []
        del _running[chat_id]
        return _pending.pop(chat_id, [])


def submit(chat_id: str, text: str) -> bool:
    """Queue ``text`` for the running turn. False when no turn is running."""
    text = (text or "").strip()
    if not text:
        return False
    with _lock:
        if chat_id not in _running:
            return False
        _pending.setdefault(chat_id, []).append(text)
        return True


def retract(chat_id: str, text: str) -> bool:
    """Remove a message not yet delivered (the UI's ✕). False once it was."""
    with _lock:
        items = _pending.get(chat_id) or []
        text = (text or "").strip()
        if text in items:
            items.remove(text)
            return True
        return False


def take(chat_id: Optional[str]) -> Optional[str]:
    """Pop every pending message for ``chat_id`` as one note, and log it."""
    if not chat_id:
        return None
    with _lock:
        items = _pending.pop(chat_id, [])
    if not items:
        return None
    for text in items:
        log_workflow_event("steer_delivered", {"text": text})
    return PREFIX + "\n\n".join(items)


def take_for_author() -> Optional[str]:
    """``take`` for the chat of the running turn, from the author's loop only."""
    # The author runs as "orchestrator"; specialists, the citation audit and
    # deck / procedure sub-agents run under their own names or a task id.
    if task_id_var.get() or agent_name_var.get() != "orchestrator":
        return None
    from .usage import usage_context_var

    return take((usage_context_var.get() or {}).get("chat_id"))


def claude_code_hooks(chat_id: Optional[str]) -> Optional[dict[str, Any]]:
    """The ``PostToolUse`` hook that hands pending messages to Claude Code."""
    if not chat_id:
        return None
    from claude_agent_sdk import HookMatcher

    async def post_tool_use(input_data: dict[str, Any], _tool_use_id: Any, _ctx: Any) -> dict[str, Any]:
        if input_data.get("agent_id"):
            return {}
        note = take(chat_id)
        if not note:
            return {}
        return {"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": note}}

    return {"PostToolUse": [HookMatcher(hooks=[post_tool_use])]}
