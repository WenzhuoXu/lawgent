"""Practice memory: what the harness has learned about how its user works.

Once a day one Claude Code run (on the subscription) reads what happened
since the last run — new chat turns, files delivered, feedback, edited files
coming back — and rewrites a small set of notes under ``state/learning/``:

- ``profile.md``     standing preferences, in every author request
- ``lessons/*.md``   one behaviour each, selected per request (``select.py``)
- ``interests.md``   what the user follows; drives the news and attention items
- ``notes/``         the run's own working notes
- ``home.json``      the front page: cards, things to attend to, the day's news

The notes are style and working preferences, never legal conclusions: law
still comes from research and goes through the audit.
"""

from .select import deck_block, memory_block
from .store import LearningStore

__all__ = ["LearningStore", "deck_block", "memory_block"]
