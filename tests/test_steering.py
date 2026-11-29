"""Messages sent mid-turn: queued per running turn, read only by the author."""

import asyncio

from legal_helper import steering
from legal_helper.logging_setup import agent_name_var, task_id_var
from legal_helper.usage import usage_context_var


def _author(chat_id: str):
    return (
        agent_name_var.set("orchestrator"),
        usage_context_var.set({"chat_id": chat_id}),
    )


def test_nothing_is_queued_without_a_running_turn():
    assert steering.submit("idle-chat", "hello") is False


def test_the_author_reads_it_once_at_the_next_boundary():
    steering.begin("c1", "r1")
    assert steering.submit("c1", "also check arbitration")
    _author("c1")
    note = steering.take_for_author()
    assert note and note.endswith("also check arbitration")
    assert steering.take_for_author() is None
    assert steering.end("c1", "r1") == []


def test_specialists_and_the_audit_never_take_it():
    steering.begin("c2", "r1")
    steering.submit("c2", "shorter please")
    _author("c2")
    token = task_id_var.set("task-1")
    try:
        assert steering.take_for_author() is None
    finally:
        task_id_var.reset(token)
    agent_name_var.set("cite-check")
    assert steering.take_for_author() is None
    # never read: the turn's end hands it back for the next message
    assert steering.end("c2", "r1") == ["shorter please"]


def test_a_late_cleanup_cannot_close_the_next_turn():
    steering.begin("c3", "r1")
    steering.begin("c3", "r2")
    assert steering.end("c3", "r1") == []
    assert steering.submit("c3", "still running")
    assert steering.end("c3", "r2") == ["still running"]


def test_take_back_before_delivery():
    steering.begin("c4", "r1")
    steering.submit("c4", "oops")
    assert steering.retract("c4", "oops") is True
    assert steering.retract("c4", "oops") is False
    assert steering.end("c4", "r1") == []


def test_claude_code_hook_skips_sub_agents():
    steering.begin("c5", "r1")
    steering.submit("c5", "use the 2023 interpretation")
    hook = steering.claude_code_hooks("c5")["PostToolUse"][0].hooks[0]
    assert asyncio.run(hook({"agent_id": "sub-1"}, None, None)) == {}
    out = asyncio.run(hook({}, None, None))
    assert out["hookSpecificOutput"]["additionalContext"].endswith("use the 2023 interpretation")
    steering.end("c5", "r1")
