"""Which notes reach a request: the profile always, lessons by relevance.

The lessons are in-context examples of how this user wants work done, and the
selection is the usual one for those: score every lesson against the request,
drop what falls under a relevance floor, pick greedily by maximal marginal
relevance so two lessons saying nearly the same thing do not both spend the
budget, stop at a token budget, and put the most relevant one last — nearest
the request. When every lesson fits the budget nothing is ranked at all.

Two rankers. ``semantic`` (default) embeds the request with bge-m3 against
cached lesson vectors. Measured 2026-11-11 on the first 36 lessons, it put
the deck lessons on a deck request where the keyword ranker put none. The
corpus search loads its models per search and releases them (~4 s a load,
on the GPU); a request cannot wait for that, so this module keeps its own
copy of the embedder on the CPU for the life of the server — about 2.3 GB of
RAM, no GPU memory, a query in a fraction of a second. While that copy is
still loading, and whenever it cannot load, ``keyword`` serves: the CJK-aware
TF-IDF the research layer uses for passages. A failure anywhere yields no
lessons, never a failed turn.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import threading
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence

from ..config import Settings
from .store import LearningStore, Lesson

log = logging.getLogger("legal_helper.learning")

MAX_LESSONS = 8
#: Marginal relevance: 1.0 ranks by relevance alone, lower values favour variety.
MMR_LAMBDA = 0.7
#: A keyword score under this share of the best one is noise.
KEYWORD_FLOOR = 0.35
#: How far over the median lesson's cosine a lesson must score to count.
SEMANTIC_MARGIN = 0.09
#: A keyword score this strong admits a lesson at half that margin.
KEYWORD_ASSIST = 0.5
#: Share of the dense score in the blended relevance; the rest is keywords.
DENSE_WEIGHT = 0.7
DECK_TOKENS = 900
_REQUEST_CHARS = 2000

_HEADER = (
    "# Practice notes\n"
    "Learned from this user's earlier work and corrections. They say how the user wants "
    "work done and written; the current request wins wherever it says otherwise. They are "
    "never a source of law, and the answer does not mention them."
)


def _tokens(text: str) -> int:
    from ..context import estimate_tokens

    return estimate_tokens(text)


def _bigrams(text: str) -> set[str]:
    t = "".join(text.lower().split())
    return {t[i:i + 2] for i in range(len(t) - 1)}


def _jaccard(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def _cos(a: Sequence[float], b: Sequence[float]) -> float:
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(x * x for x in b)) or 1.0
    return sum(x * y for x, y in zip(a, b)) / (na * nb)


# --- scoring -----------------------------------------------------------------

def _keyword(query: str, lessons: list[Lesson]) -> tuple[list[float], list[list[float]]]:
    """Relevance in [0, 1] per lesson and the lesson-to-lesson similarity."""
    from ..research.semantic import keyword_scores

    raw = keyword_scores(query, [l.text for l in lessons])
    top = max(raw, default=0.0)
    rel = [(s / top if top else 0.0) for s in raw]
    rel = [r if r >= KEYWORD_FLOOR else 0.0 for r in rel]
    grams = [_bigrams(l.text) for l in lessons]
    sim = [[_jaccard(a, b) for b in grams] for a in grams]
    return rel, sim


def _vector_cache(root: Path) -> Path:
    return root / ".vectors.json"


class _CpuEmbedder:
    """bge-m3 on the CPU, loaded once in the background and kept."""

    def __init__(self) -> None:
        self._model: Any = None
        self._lock = threading.Lock()
        self._loading = False
        self.failed = False

    def ready(self) -> bool:
        return self._model is not None

    def warm(self) -> None:
        """Start loading if nothing has; returns at once."""
        with self._lock:
            if self._model is not None or self._loading or self.failed:
                return
            self._loading = True
        threading.Thread(target=self._load, daemon=True, name="learning-embedder").start()

    def _load(self) -> None:
        try:
            from sentence_transformers import SentenceTransformer

            from ..rag.embeddings import BgeM3Embedder

            model = SentenceTransformer(BgeM3Embedder.name, device="cpu")
            with self._lock:
                self._model = model
        except Exception:  # noqa: BLE001 — the keyword ranker serves instead
            log.warning("the lesson embedder did not load; ranking by keyword", exc_info=True)
            self.failed = True
        finally:
            self._loading = False

    def encode(self, texts: list[str]) -> list[list[float]]:
        if self._model is None:
            raise RuntimeError("the lesson embedder is not loaded")
        out = self._model.encode(texts, normalize_embeddings=True, convert_to_numpy=True)
        return out.tolist()


EMBEDDER = _CpuEmbedder()


def lesson_vectors(store: LearningStore, lessons: list[Lesson], extra: Sequence[str] = ()) -> tuple[list[list[float]], list[list[float]]]:
    """Vectors for ``lessons`` (cached by content) and for ``extra`` texts.

    A lesson is re-embedded only when its text changed.
    """
    path = _vector_cache(store.root)
    try:
        cache = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}
    keys = [hashlib.sha256(l.text.encode("utf-8")).hexdigest()[:24] for l in lessons]
    missing = [i for i, k in enumerate(keys) if k not in cache]
    texts = [lessons[i].text for i in missing] + list(extra)
    vecs: list[list[float]] = EMBEDDER.encode(texts) if texts else []
    for i, vec in zip(missing, vecs):
        cache[keys[i]] = [round(float(x), 5) for x in vec]
    if missing:
        live = set(keys)
        try:
            path.write_text(json.dumps({k: v for k, v in cache.items() if k in live}), encoding="utf-8")
        except OSError:
            pass
    return [cache[k] for k in keys], vecs[len(missing):]


def _semantic(store: LearningStore, query: str, lessons: list[Lesson]) -> tuple[list[float], list[list[float]]]:
    """Dense similarity, read against the request's own baseline, plus keywords.

    bge-m3 cosines sit in a narrow band and move with the request's length: a
    lesson that matches scores 0.55–0.68, and "谢谢" still scores 0.50 against
    its best lesson. What separates them is the margin over the median lesson
    for the same request — 0.14–0.26 for real matches, at most 0.07 for small
    talk and for requests no lesson is about (calibrated 2026-11-11 on eleven
    requests against 36 lessons). A literal term match counts too, as in the
    corpus search: it is what brings a deck lesson to a request that says PPT
    but is otherwise about the report the deck is made from.
    """
    vecs, (qvec,) = lesson_vectors(store, lessons, [query])
    cos = [_cos(qvec, v) for v in vecs]
    median = sorted(cos)[len(cos) // 2]
    margin = [c - median for c in cos]
    top = max(margin, default=0.0)
    key, _ = _keyword(query, lessons)
    rel = []
    for m, k in zip(margin, key):
        if m >= SEMANTIC_MARGIN or (m >= SEMANTIC_MARGIN / 2 and k >= KEYWORD_ASSIST):
            rel.append(DENSE_WEIGHT * (m / top if top > 0 else 0.0) + (1 - DENSE_WEIGHT) * k)
        else:
            rel.append(0.0)
    sim = [[_cos(a, b) for b in vecs] for a in vecs]
    return rel, sim


def _mmr(rel: list[float], sim: list[list[float]], costs: list[int], budget: int, limit: int) -> list[int]:
    """Indices picked by marginal relevance until the budget or ``limit``."""
    picked: list[int] = []
    left = [i for i, r in enumerate(rel) if r > 0]
    spent = 0
    while left and len(picked) < limit:
        best = max(
            left,
            key=lambda i: MMR_LAMBDA * rel[i]
            - (1 - MMR_LAMBDA) * max((sim[i][j] for j in picked), default=0.0),
        )
        left.remove(best)
        if spent + costs[best] > budget:
            continue  # a shorter lesson further down may still fit
        picked.append(best)
        spent += costs[best]
    return picked


def select_lessons(
    store: LearningStore,
    query: str,
    lessons: list[Lesson],
    *,
    budget_tokens: int,
    ranker: str = "semantic",
) -> tuple[list[Lesson], str]:
    """The lessons for ``query``, least relevant first, and how they were chosen."""
    if not lessons or budget_tokens <= 0:
        return [], "none"
    costs = [_tokens(_render(l)) for l in lessons]
    if sum(costs) <= budget_tokens and len(lessons) <= MAX_LESSONS:
        return lessons, "all"
    method = ranker
    if ranker == "semantic" and not EMBEDDER.ready():
        EMBEDDER.warm()  # this request does not wait for it
        method = "keyword"
    try:
        if method == "semantic":
            rel, sim = _semantic(store, query, lessons)
        else:
            rel, sim = _keyword(query, lessons)
    except Exception as exc:  # noqa: BLE001 — the embedder is optional equipment
        log.warning("semantic lesson ranking failed (%s); using keywords", exc)
        rel, sim = _keyword(query, lessons)
        method = "keyword"
    order = _mmr(rel, sim, costs, budget_tokens, MAX_LESSONS)
    order.sort(key=lambda i: rel[i])
    return [lessons[i] for i in order], method


# --- rendering ---------------------------------------------------------------

def _render(lesson: Lesson) -> str:
    text = f"- [{lesson.kind}] When: {lesson.when}\n  {lesson.body.replace(chr(10), chr(10) + '  ')}"
    if lesson.path and Path(lesson.path).is_file():
        # An example teaches more than the rule: the author can open it.
        text += f"\n  Model document to follow: `{lesson.path}`"
    return text


def memory_block(
    settings: Settings,
    request: str,
    *,
    attachments: Iterable[Path] = (),
    skill_hint: Optional[str] = None,
    chat_id: Optional[str] = None,
) -> str:
    """The practice notes for one author request, or ``""``.

    Goes in the request tail, never the system prompt: it changes per request
    and daily, and the cached prefix must survive both.
    """
    if not getattr(settings, "learning_enabled", True):
        return ""
    try:
        store = LearningStore.for_settings(settings)
        profile = store.profile()
        lessons = store.lessons()
        if not profile and not lessons:
            return ""
        query = "\n".join(
            p for p in ((request or "")[:_REQUEST_CHARS], " ".join(Path(a).name for a in attachments), skill_hint or "") if p
        )
        chosen, method = select_lessons(
            store,
            query,
            lessons,
            budget_tokens=int(getattr(settings, "learning_lesson_tokens", 1200)),
            ranker=str(getattr(settings, "learning_ranker", "semantic")),
        )
        store.log_selection(chat_id, [l.slug for l in chosen], method)
        parts = [_HEADER]
        if profile:
            parts.append(profile)
        if chosen:
            parts.append("## Notes for requests like this one\n" + "\n".join(_render(l) for l in chosen))
        return "\n\n".join(parts)
    except Exception:  # noqa: BLE001 — memory must never fail a turn
        log.exception("practice notes could not be built")
        return ""


def deck_block(settings: Settings) -> str:
    """The user's standing deck preferences, for whoever builds the deck.

    The deck sub-agent sees only its brief, so these go in with it: every
    ``deck`` lesson, newest first, as far as the budget reaches.
    """
    if not getattr(settings, "learning_enabled", True):
        return ""
    try:
        lessons = [l for l in LearningStore.for_settings(settings).lessons() if l.kind == "deck"]
    except Exception:  # noqa: BLE001
        return ""
    lessons.sort(key=lambda l: l.updated, reverse=True)
    lines: list[str] = []
    spent = 0
    for lesson in lessons:
        line = f"- {lesson.when}: {' '.join(lesson.body.split())}"
        spent += _tokens(line)
        if spent > DECK_TOKENS:
            break
        lines.append(line)
    if not lines:
        return ""
    return (
        "## The user's standing deck preferences\n\n"
        "Learned from their comments on earlier decks. They govern design and structure "
        "choices the request leaves open; they add no content.\n\n" + "\n".join(lines)
    )
