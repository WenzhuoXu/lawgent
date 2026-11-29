"""Malaysia: the Judiciary's eJudgment portal (grounds of judgment).

Search runs over a local catalogue of the portal's listing. The portal's own
search (the ASMX JSON service ``ejudgment.kehakiman.gov.my/EJudgmentWeb/
eJudgmentService.asmx``, ``GetEJudgmentPortalSearchList``) matches catchwords
("KeyWord"), parties and case number with a scan the court's database cuts
off at 30 s: since 2026-11 nearly every word search ends in its HTTP 500, on
the portal's own page too, while the plain listing (no search words, 20 per
page, by month) still answers. So a background crawler reads that listing
month by month, newest first, one request at a time, and keeps it under
``<state>/legal_docs/index/my.ejudgment/`` (one JSONL per month, resumable;
the current and previous month are re-read twice a day). About 33,000
judgments (~1,700 pages): the first full pass takes many hours at the
server's 15-40 s a page. Until it is complete, a search that the catalogue
cannot fill also tries the live search once and says what the catalogue
covers. ``LEGAL_HELPER_MY_CATALOGUE=0`` turns the crawler off.

Fetch: the grounds-of-judgment PDF from the e-Filing downloader
(``efs.kehakiman.gov.my/EFSWeb/DocDownloader.aspx``). That path is disallowed
for crawlers in efs.kehakiman.gov.my/robots.txt, so it is read only for one
document per explicit legal_fetch, never during search or the health probe.
Pinpoints are the judgment's own paragraph numbers ("[12]", "12."). Many PDFs
are scans whose only text layer is the e-Filing serial-number stamp; those
pages are read by OCR.

Not covered: legislation. Laws of Malaysia Online (lom.agc.gov.my) signs every
link and encrypts its search and listing responses in the browser, a
deliberate anti-automation design, so there is no Malaysian legislation
source here. No key.
"""

from __future__ import annotations

import html as _html
import json
import os
import re
import threading
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import httpx

from ...connectors.base import USER_AGENT, request_with_retry
from ..base import Hit, LegalDoc, Source, SourceUnavailable
from ..textify import bytes_to_text, normalize_lines

_SVC = "https://ejudgment.kehakiman.gov.my/EJudgmentWeb/eJudgmentService.asmx/GetEJudgmentPortalSearchList"
_DOC = "https://efs.kehakiman.gov.my/EFSWeb/DocDownloader.aspx"
_PORTAL = "https://ejudgment.kehakiman.gov.my/ejudgmentweb/PortalJudgmentList.aspx"
_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_COURTS = {"fc": "FC", "federal": "FC", "federal court": "FC", "mahkamah persekutuan": "FC",
           "coa": "COA", "ca": "COA", "court of appeal": "COA", "mahkamah rayuan": "COA",
           "hc": "HC", "high": "HC", "high court": "HC", "mahkamah tinggi": "HC"}
_COURT_EN = {"Mahkamah Persekutuan": "Federal Court", "Mahkamah Rayuan": "Court of Appeal",
             "Mahkamah Tinggi": "High Court", "Mahkamah Sesyen": "Sessions Court",
             "Mahkamah Majistret": "Magistrates' Court"}
_HITS: dict[str, dict[str, Any]] = {}
_HITS_LOCK = threading.Lock()
_STAMP = re.compile(
    r"S/N\s+\S+\s*\*\*Note\s*:\s*Serial number will be used to verify the originality of this document "
    r"via\s+eFILING portal", re.I)
_STAMP_HEAD = re.compile(r"^\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2}:\d{2}(?:\s+\S+\s+Kand\.\s*\d+)?\s*$")


def _plain(s: Any) -> str:
    s = re.sub(r"<br\s*/?>", "\n", str(s or ""), flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    return _html.unescape(s)


def _ms_date(v: Any) -> Optional[str]:
    m = re.search(r"/Date\((-?\d+)\)/", str(v or ""))
    if not m:
        return None
    return datetime.fromtimestamp(int(m.group(1)) / 1000, tz=timezone.utc).date().isoformat()


def _parties(raw: Any) -> tuple[str, list[str], list[str]]:
    text = _plain(raw)
    parts = re.split(r"\n\s*(?:RESPONDEN|RESPONDENT|DEFENDAN|DEFENDANT)\s*\n", text, maxsplit=1)
    def names(block: str) -> list[str]:
        out = []
        for ln in block.split("\n"):
            ln = re.sub(r"^\s*\d+\s*\.\s*\)\s*", "", ln).strip()
            if ln and not re.fullmatch(r"(PERAYU|APPELLANT|PLAINTIF|PLAINTIFF|PEMOHON|APPLICANT)", ln, re.I):
                out.append(ln)
        return out
    first = names(parts[0])
    second = names(parts[1]) if len(parts) > 1 else []
    def short(ns: list[str]) -> str:
        if not ns:
            return ""
        n0 = re.sub(r"\s*\(.*$", "", ns[0]).strip()
        return n0 + (" & Ors" if len(ns) > 2 else " & Anor" if len(ns) == 2 else "")
    title = " v ".join(x for x in (short(first), short(second)) if x)
    return title, first, second


def _case_no(raw: Any) -> tuple[str, str]:
    text = _plain(raw)
    m = re.match(r"^\s*(.*?)\s*(?:\n\s*\((.*?)\))?\s*$", text, re.S)
    num = (m.group(1) if m else text).strip()
    court = (m.group(2) if m and m.group(2) else "").strip()
    return num, court


def _search_page(query: str, *, court: str = "ALL", judge: str = "", page: int = 1, ap_from: Optional[str] = None,
                 ap_to: Optional[str] = None, attempts: int = 2) -> dict[str, Any]:
    body = {"Param": {
        "CourtCategory": "", "Court": "", "JurisdictionType": court, "DateOfAPFrom": ap_from, "DateOfAPTo": ap_to,
        "DateOfResultFrom": None, "DateOfResultTo": None, "Search": query, "JudgeName": judge, "CaseType": "",
        "CurrPage": page, "Ordering": "DATE_OF_AP_DESC",
    }}
    try:
        # A page takes 7-40 s; a word search the database cannot finish in 30 s comes back as HTTP 500.
        resp = request_with_retry("POST", _SVC, json_body=body, headers={
            "User-Agent": USER_AGENT, "Content-Type": "application/json; charset=utf-8"},
            timeout=httpx.Timeout(75.0, connect=10.0), attempts=attempts)
        return (resp.json() or {}).get("d") or {}
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 500 and query:
            raise SourceUnavailable("eJudgment's search timed out on the court's server (HTTP 500 after its 30 s "
                                    "database limit)") from exc
        raise SourceUnavailable(f"eJudgment search service unreachable: {exc}") from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise SourceUnavailable(f"eJudgment search service unreachable: {type(exc).__name__}: {exc}") from exc


# ------------------------------------------------------------------ catalogue

_CAT_LOCK = threading.Lock()
_CRAWLER: Optional[threading.Thread] = None
_CACHE: dict[str, Any] = {"sig": None, "rows": [], "by_doc": {}}
_FIRST_YEAR = 2010
_PAUSE_S = 2.0
_REFRESH_S = 12 * 3600
_LIVE_DOWN_UNTIL = [0.0]
_STOP = {"the", "and", "of", "in", "for", "to", "a", "an", "on", "by", "with", "v", "vs", "or", "is", "be"}


def _cat_dir() -> Path:
    from ...config import load_settings

    d = Path(load_settings().state_dir) / "legal_docs" / "index" / "my.ejudgment"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower()


def _slim(it: dict[str, Any]) -> Optional[dict[str, Any]]:
    """One listing item, reduced to what search and fetch use."""
    docs = [{"id": d["DocumentID"].lower(), "name": d.get("APDocName"), "by": d.get("APPreparedBy"),
             "decision": d.get("DecisionCategory")}
            for d in it.get("ListOfAPDoc") or [] if d.get("DocumentID") and not d.get("IsExpunged")]
    if not docs:
        return None
    return {"uid": it.get("eJudgUniqueID") or docs[0]["id"], "case": _plain(it.get("CaseNo")),
            "parties": _plain(it.get("Parties")), "kw": _plain(it.get("KeyWord")).strip(),
            "ap": _ms_date(it.get("DateOfAP")), "result": _ms_date(it.get("DateOfResult")),
            "judge": it.get("Judge"), "coram": _plain(it.get("CorumJudge")).strip(), "docs": docs}


def _meta_path() -> Path:
    return _cat_dir() / "meta.json"


def _load_meta() -> dict[str, Any]:
    try:
        return json.loads(_meta_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"months": {}}


def _save_meta(meta: dict[str, Any]) -> None:
    tmp = _meta_path().with_suffix(".tmp")
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=0), encoding="utf-8")
    tmp.replace(_meta_path())


def _append(ym: str, items: list[dict[str, Any]], known: set[str]) -> int:
    new = 0
    lines = []
    for it in items:
        rec = _slim(it)
        if rec and rec["uid"] not in known:
            known.add(rec["uid"])
            lines.append(json.dumps(rec, ensure_ascii=False))
            new += 1
    if lines:
        with (_cat_dir() / f"{ym}.jsonl").open("a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    return new


def _month_range(ym: str) -> tuple[str, str]:
    y, m = int(ym[:4]), int(ym[5:7])
    first = date(y, m, 1)
    last = date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)
    return first.isoformat(), last.isoformat()


def _listing(ym: str, page: int) -> dict[str, Any]:
    """One listing page, retried until it comes back: the crawler waits out a slow server.

    Under load the same request either answers in ~20 s or dies at the
    database's 30 s limit, at random, so a failure is retried after 30 s (one
    request in flight, about one a minute); after 20 failures in a row the
    server is treated as down and asked every 10 minutes.
    """
    a, b = _month_range(ym)
    failures = 0
    while True:
        try:
            return _search_page("", page=page, ap_from=a, ap_to=b, attempts=1)
        except SourceUnavailable:
            failures += 1
            time.sleep(30.0 if failures < 20 else 600.0)


def _crawl_month(ym: str, meta: dict[str, Any], known: set[str], *, refresh: bool = False) -> None:
    st = meta["months"].setdefault(ym, {"done": 0, "pages": None, "total": None, "complete": False})
    page = 1 if refresh else int(st.get("done") or 0) + 1
    while True:
        d = _listing(ym, page)
        items = d.get("ListOfSearchItem") or []
        st["pages"], st["total"] = int(d.get("TOTAL_PAGE") or 0), int(d.get("TOTAL_RECORD") or 0)
        new = _append(ym, items, known)
        if not refresh:
            st["done"] = page
        last = page >= st["pages"] or not items or (refresh and new == 0)
        if last:
            st["complete"] = True
            st["checked"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with _CAT_LOCK:
            _save_meta(meta)
        if last:
            return
        page += 1
        time.sleep(_PAUSE_S)


def _prev(ym: str) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y - (m == 1):04d}-{(m - 2) % 12 + 1:02d}"


def _crawl() -> None:
    import fcntl

    lock = (_cat_dir() / "crawl.lock").open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)  # one crawler per catalogue, across processes
    except OSError:
        lock.close()
        return
    try:
        meta = _load_meta()
        known = {r["uid"] for r in _rows()}
        now = datetime.now(timezone.utc)
        cur = f"{date.today():%Y-%m}"
        for ym in (cur, _prev(cur)):
            st = meta["months"].get(ym) or {}
            if st.get("complete"):
                checked = datetime.fromisoformat(st.get("checked") or "2000-01-01T00:00:00+00:00")
                if (now - checked).total_seconds() < _REFRESH_S:
                    continue
                _crawl_month(ym, meta, known, refresh=True)
            else:
                _crawl_month(ym, meta, known)
        ym, empty = _prev(_prev(cur)), 0
        while int(ym[:4]) >= _FIRST_YEAR and empty < 12:
            st = meta["months"].get(ym) or {}
            if not st.get("complete"):
                _crawl_month(ym, meta, known)
                st = meta["months"][ym]
            empty = empty + 1 if not st.get("total") else 0
            ym = _prev(ym)
        meta["backfill_complete"] = True
        with _CAT_LOCK:
            _save_meta(meta)
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        lock.close()


def _safe_crawl() -> None:
    while True:
        try:
            _crawl()
            return
        except Exception:  # noqa: BLE001 — a background crawl never raises; it rests and resumes
            time.sleep(600.0)


def _ensure_crawler() -> None:
    global _CRAWLER
    if os.getenv("LEGAL_HELPER_MY_CATALOGUE", "").strip().lower() in ("0", "off", "false", "no"):
        return
    with _CAT_LOCK:
        if _CRAWLER is not None and _CRAWLER.is_alive():
            return
        _CRAWLER = threading.Thread(target=_safe_crawl, daemon=True, name="my-ejudgment-catalogue")
        _CRAWLER.start()


def _rows() -> list[dict[str, Any]]:
    d = _cat_dir()
    files = sorted(d.glob("*.jsonl"))
    sig = tuple((f.name, f.stat().st_size) for f in files)
    with _CAT_LOCK:
        if _CACHE["sig"] == sig:
            return _CACHE["rows"]
    by_uid: dict[str, dict[str, Any]] = {}
    for f in files:
        try:
            for line in f.read_text(encoding="utf-8").splitlines():
                try:
                    rec = json.loads(line)
                except ValueError:
                    continue  # a line cut short by a stopped crawl
                by_uid[rec["uid"]] = rec
        except OSError:
            continue
    rows = sorted(by_uid.values(), key=lambda r: r.get("ap") or "", reverse=True)
    for r in rows:
        r["_hay"] = _fold(" ".join([r.get("kw") or "", r.get("parties") or "", r.get("case") or "",
                                    r.get("judge") or "", r.get("coram") or ""]))
    by_doc = {d["id"]: r for r in rows for d in r["docs"]}
    with _CAT_LOCK:
        _CACHE.update(sig=sig, rows=rows, by_doc=by_doc)
    return rows


def _state() -> dict[str, Any]:
    meta = _load_meta()
    months = sorted(k for k, v in meta.get("months", {}).items() if v.get("complete") or v.get("done"))
    records = len(_rows())
    if not months:
        span = "in no month yet"
    elif len(months) == 1:
        span = f"in {months[0]} (so far)"
    else:
        span = f"between {months[0]} and {months[-1]}"
    return {"complete": bool(meta.get("backfill_complete")), "records": records, "span": span}


_COURT_CODE = {"Mahkamah Persekutuan": "FC", "Mahkamah Rayuan": "COA", "Mahkamah Tinggi": "HC"}


def _local_search(q: str, *, court: str = "ALL", judge: str = "") -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rows = _rows()
    state = _state()
    ql = _fold(q).strip('" ')
    words = [w for w in re.findall(r"[\w'./()-]+", ql) if len(w) > 1 and w not in _STOP]
    jf = _fold(judge)
    scored: list[tuple[float, str, dict[str, Any]]] = []
    for need in (len(words), max(1, -(-len(words) * 3 // 5))):  # every word, then 60% of them
        for r in rows:
            if court != "ALL" and _COURT_CODE.get(_case_no(r.get("case"))[1]) != court:
                continue
            hay = r["_hay"]
            if jf and jf not in hay:
                continue
            found = [w for w in words if w in hay]
            if len(found) < need or not words:
                continue
            kw = _fold(r.get("kw") or "")
            score = sum(kw.count(w) for w in found) * 2 + len(found) * 3 + (5 if ql and ql in hay else 0)
            scored.append((score, r.get("result") or r.get("ap") or "", r))
        if scored or len(words) < 3:
            break
    scored.sort(key=lambda x: (x[0], x[1]), reverse=True)  # best match, then newest
    return [r for _, _, r in scored], state


class EJudgmentSource(Source):
    id = "my.ejudgment"
    name = "eJudgment — Judiciary of Malaysia (ejudgment.kehakiman.gov.my)"
    jurisdictions = ("MY",)
    kinds = ("case",)
    modes = ("keyword",)
    languages = ("en", "ms")
    homepage = _PORTAL
    coverage = (
        "Grounds of judgment of the Federal Court, Court of Appeal and High Court (mostly 2018 on), in "
        "English or Bahasa Malaysia. Search matches catchwords, parties, case numbers and judges (not the "
        "judgment text), best match first, from a local catalogue of the portal (still filling while a hit "
        "carries index_note): use legal terms ('Montreal Convention', 'carriage by air', 'AirAsia'). Fetch "
        "reads the judgment PDF (one per request; scans are OCR'd), cut at its paragraph numbers. No "
        "legislation (Laws of Malaysia Online is deliberately not automatable). filters: court (FC|COA|HC), judge."
    )
    probe = {"query": "contract", "kind": "case", "search_only": True}

    def search(self, query, *, kind="any", mode="keyword", limit=10, filters=None):
        if kind == "legislation":
            return []
        filters = filters or {}
        court = _COURTS.get(str(filters.get("court") or "").strip().lower(), "ALL")
        judge = str(filters.get("judge") or "")
        q = query.strip()
        _ensure_crawler()
        recs, state = _local_search(q, court=court, judge=judge)
        hits = [self._hit(r) for r in recs[:limit]]
        if state["complete"]:
            return hits
        note = (f"eJudgment's own search is timing out on the court's server, so this searched a local catalogue "
                f"of its listing that so far holds {state['records']} judgments published {state['span']}; older "
                f"months are still being read.")
        if len(hits) < limit and time.monotonic() >= _LIVE_DOWN_UNTIL[0]:
            try:
                items = _search_page(q, court=court, judge=judge, attempts=1).get("ListOfSearchItem") or []
            except SourceUnavailable as exc:
                _LIVE_DOWN_UNTIL[0] = time.monotonic() + 15 * 60  # each failure costs ~31 s; let it rest
                if not hits:
                    raise SourceUnavailable(f"{exc}. {note} Try a party name or a case number, or retry later.") from exc
                items = []
            seen = {h.ref for h in hits}
            for it in items:
                rec = _slim(it)
                if rec and self.ref(rec["docs"][0]["id"]) not in seen and len(hits) < limit:
                    hits.append(self._hit(rec))
                    seen.add(hits[-1].ref)
            note += " The live search was also tried."
        elif not hits:
            raise SourceUnavailable(f"Nothing in the catalogue yet matches, and eJudgment's own search failed in the "
                                    f"last 15 minutes, so it was not retried. {note}")
        if hits:
            hits[0].extra["index_note"] = note
        return hits

    def _hit(self, rec: dict[str, Any]) -> Hit:
        title, first, second = _parties(rec.get("parties"))
        num, court_ms = _case_no(rec.get("case"))
        court_name = _COURT_EN.get(court_ms, court_ms)
        decided = rec.get("result")
        docs = rec["docs"]
        meta = {
            "case_number": num, "court": court_name, "decision_date": decided,
            "judgment_published": rec.get("ap"), "judge": rec.get("judge"),
            "coram": [x for x in (rec.get("coram") or "").split("\n") if x.strip()] or None,
            "parties": {"first": first, "second": second}, "catchwords": rec.get("kw") or "",
            "title": title,
        }
        for d in docs:
            with _HITS_LOCK:
                _HITS[d["id"]] = {**meta, "document": d.get("name"), "prepared_by": d.get("by"),
                                  "decision": d.get("decision")}
        main = docs[0]
        return Hit(
            ref=self.ref(main["id"]), title=title or num, source=self.id, kind="case",
            url=_PORTAL, date=decided, citation=f"{num} ({court_name})" if court_name else num,
            snippet=" ".join((rec.get("kw") or "").split())[:500],
            extra={k: v for k, v in {
                "court": court_name, "judge": rec.get("judge"), "document": main.get("name"),
                "decision": main.get("decision") or None,
                "other_judgments": [self.ref(d["id"]) for d in docs[1:]] or None,
            }.items() if v},
        )

    def fetch(self, native_id, *, language=None):
        doc_id = native_id.strip().lower()
        if not _UUID.match(doc_id):
            raise ValueError("eJudgment refs are document ids (my.ejudgment:<uuid>); take them from legal_search")
        resp = request_with_retry("GET", _DOC, params={"DocumentID": doc_id, "Inline": "true"},
                                  headers={"User-Agent": USER_AGENT}, timeout=httpx.Timeout(120.0, connect=10.0))
        ctype = resp.headers.get("content-type", "")
        if "pdf" not in ctype.lower() and not resp.content.startswith(b"%PDF"):
            raise ValueError(f"eJudgment document {doc_id} did not come back as a PDF ({ctype or 'no type'})")
        text, how = _judgment_text(resp.content)
        with _HITS_LOCK:
            known = dict(_HITS.get(doc_id) or {})
        if not known:
            _rows()
            rec = _CACHE["by_doc"].get(doc_id)
            if rec:
                self._hit(rec)
                with _HITS_LOCK:
                    known = dict(_HITS.get(doc_id) or {})
        title = known.pop("title", "") or _title_from_text(text) or doc_id
        meta: dict[str, Any] = {k: v for k, v in known.items() if v}
        meta["date"] = known.get("decision_date")
        meta["citation"] = (f"{known.get('case_number')} ({known.get('court')})"
                            if known.get("case_number") else None)
        meta["read_from"] = how
        meta = {k: v for k, v in meta.items() if v}
        if not text.strip():
            meta["no_text_reason"] = "the judgment PDF has no readable text (scan; OCR found nothing)"
        lang = "en" if len(re.findall(r"\b(the|of|and)\b", text[:20000], re.I)) > 30 else "ms"
        return LegalDoc(
            ref=self.ref(doc_id), title=title, source=self.id, text=text,
            url=f"{_DOC}?DocumentID={doc_id}&Inline=true", kind="case", language=lang, metadata=meta,
        )


def _strip_stamps(text: str) -> str:
    out = []
    for ln in text.split("\n"):
        s = _STAMP.sub("", ln).strip()
        if _STAMP_HEAD.match(s) or re.fullmatch(r"S/N\s+[A-Za-z0-9+/=]{12,}", s) or re.match(
                r"^\*{0,2}\s*Note\s*:\s*Serial number will be used to verify", s, re.I):
            continue
        s = re.sub(r"^\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2}:\d{2}\s+\S+\s+Kand\.\s*\d+\s*", "", s)
        if re.fullmatch(r"(?:Page|Muka surat)\s+\d+\s+(?:of|daripada)\s+\d+", s, re.I):
            continue
        out.append(s)
    return normalize_lines("\n".join(out))


def _body_chars(text: str) -> int:
    return sum(1 for ch in re.sub(r"^\[page [^\]]*\]$", "", text, flags=re.M) if not ch.isspace())


def _judgment_text(data: bytes) -> tuple[str, str]:
    """PDF → text; pages whose only text is the e-Filing stamp are OCR'd.

    The shared reader treats a full-page scan carrying a >100-character stamp
    as a text page, so it would return 30 pages of serial numbers.
    """
    text = _strip_stamps(bytes_to_text(data, "application/pdf", name_hint="x.pdf"))
    pages = max(1, len(re.findall(r"^\[page \d+", text, flags=re.M)))
    if _body_chars(text) >= 400 * pages:
        return text, "PDF text layer"
    try:
        return _ocr_scan(data), "PDF scan read by OCR (RapidOCR); check names, amounts and dates"
    except Exception as exc:  # noqa: BLE001 — return what the text layer had
        return text, f"PDF text layer (OCR failed: {type(exc).__name__}: {exc})"


def _ocr_scan(data: bytes) -> str:
    import hashlib

    import pypdfium2 as pdfium

    from ...documents.ocr import ocr_pdf_page, ocr_unavailable_reason
    from ...documents.pdf import page_layers
    from ..textify import raw_dir

    reason = ocr_unavailable_reason()
    if reason:
        raise RuntimeError(reason)
    sha = hashlib.sha256(data).hexdigest()
    path = raw_dir() / f"{sha[:32]}.pdf"
    if not path.exists():
        path.write_bytes(data)
    pdf = pdfium.PdfDocument(str(path))
    blocks: list[str] = []
    ocr_pages = 0
    try:
        layers = page_layers(pdf, list(range(len(pdf))))
        for layer in layers:
            own = _strip_stamps(layer.text)
            if sum(1 for ch in own if not ch.isspace()) >= 100 or layer.image_share < 0.25:
                blocks.append(f"[page {layer.number}]\n{own}")
                continue
            result = ocr_pdf_page(pdf, layer.number - 1, sha)
            ocr_pages += 1
            blocks.append(f"[page {layer.number} · OCR]\n{_strip_stamps(result.text)}")
    finally:
        pdf.close()
    head = (f"[OCR: {ocr_pages} of {len(blocks)} pages are scans read by OCR; recognition errors are possible — "
            "check names, amounts, dates and paragraph numbers against the PDF]")
    return normalize_lines(head + "\n\n" + "\n\n".join(blocks))


def _title_from_text(text: str) -> str:
    m = re.search(r"\bBETWEEN\b\s*\n(.{3,120}?)\s*(?:\.{2,}|…)?\s*(?:APPELLANT|PLAINTIFF|APPLICANT|PERAYU|PLAINTIF|PEMOHON)", text, re.S)
    n = re.search(r"\bAND\b\s*\n(.{3,120}?)\s*(?:\.{2,}|…)?\s*(?:RESPONDENT|DEFENDANT|RESPONDEN|DEFENDAN)", text, re.S)
    if m and n:
        a = " ".join(m.group(1).split()).strip(". ")
        b = " ".join(n.group(1).split()).strip(". ")
        return f"{a} v {b}"
    return ""


SOURCES = [EJudgmentSource()]
