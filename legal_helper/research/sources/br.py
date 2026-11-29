"""Brazil: federal legislation (normas.leg.br), the STF and the STJ.

br.normas — normas.leg.br, the Congresso Nacional's federal legislation portal
(Senado Federal and Câmara dos Deputados): the Constitution and its emendas,
leis complementares and ordinárias, decretos-lei, medidas provisórias and
decretos, each addressed by its URN LEX (``urn:lex:br:federal:lei:1986-12-19;7565``).
Search is the portal's own catalogue (``legis.senado.leg.br/sigen/api/catalogo/basico``),
which matches the ementa, the act's nickname ("Código Brasileiro de
Aeronáutica") and its number, newest first; a citation ("Lei 7.565/1986",
"Lei nº 8.078") is resolved by its number and type. Fetch reads the norm's
JSON-LD record (``normas.leg.br/api/public/normas``) and the text it lists:
the current consolidated text ("Compilação Monovigente", kept by the Câmara;
unofficial legal value) when there is one, else the original publication in
the Diário Oficial da União. The Constitution also has English and French
translations (language="en" / "fr"). Articles are cut at "Art. N" in Brazil's
own numbering: "Art. 1.022" is key 1022 and "Art. 251-A" is 251-A. The ADCT
is a norm of its own. Numbered decrees are missing from the catalogue, so a
cited act it lacks is looked up in the Senado's register
(``legis.senado.leg.br/dadosabertos/legislacao/lista``).

br.stf — the Supremo Tribunal Federal's jurisprudence search (the
jurisprudencia.stf.jus.br portal's own Elasticsearch API): acórdãos with full
text, decisões monocráticas, súmulas and the Informativo, with the tese of a
repercussão geral theme, indexação and legislação citada.

br.stj — the Superior Tribunal de Justiça's SCON (scon.stj.jus.br): acórdãos
of every year with ementa, relator, órgão julgador and the STJ's own citation
line, newest first; súmulas and decisões monocráticas by ``base``. Fetch adds
the acórdão's inteiro teor (the court's PDF).

Not covered: infralegal regulation (ANAC resoluções, RBACs, portarias), state
and municipal law, and the other courts. Planalto (planalto.gov.br) resets
connections from this host and LexML sits behind a bot check, so neither is
used. All three are open, no key.
"""

from __future__ import annotations

import html as _html
import re
import unicodedata
from datetime import date
from typing import Any, Optional
from urllib.parse import quote

import httpx

from ...connectors.base import USER_AGENT, request_with_retry
from ..base import Hit, LegalDoc, Source, SourceUnavailable
from ..textify import bytes_to_text, html_to_text, normalize_lines

_UA = {"User-Agent": USER_AGENT}
_JSON = {**_UA, "Accept": "application/json"}
_LONG = httpx.Timeout(90.0, connect=10.0)


def _fold(s: str) -> str:
    """Lower case without accents: 'Aeronáutica' and 'aeronautica' compare equal."""
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower()


def _br_date(s: str) -> Optional[str]:
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", s or "")
    return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}" if m else None


# ================================================================ legislation

_SIGEN = "https://legis.senado.leg.br/sigen/api/catalogo/basico"
_NORMAS = "https://normas.leg.br/api/public/normas"
_NORMAS_PAGE = "https://normas.leg.br/?urn="
_CF_URN = "urn:lex:br:federal:constituicao:1988-10-05;1988"
_URN = re.compile(r"^urn:lex:br:[a-z.]+:[a-z.]+:\d{4}-\d{2}-\d{2};[\w.\-]+$")

#: How a citation names the act → the catalogue's ``tipo`` and the Senado's sigla.
_TIPOS = [
    (r"lei\s+complementar|lcp?", "lei.complementar", "LCP"),
    (r"decreto[\s-]*lei|del", "decreto.lei", "DEL"),
    (r"medida\s+provis[óo]ria|mpv?", "medida.provisoria", "MPV"),
    (r"emenda\s+constitucional|ec", "emenda.constitucional", "EMC"),
    (r"lei", "lei", "LEI"),
    (r"decreto|dec", "decreto", "DEC"),
]
_SIGLA = {tipo: sigla for _, tipo, sigla in _TIPOS}
_SENADO_LIST = "https://legis.senado.leg.br/dadosabertos/legislacao/lista"
_ADCT_URN = "urn:lex:br:federal:ato.disposicoes.constitucionais.transitorias:1988-10-05;1988"
_ADCT_QUERY = re.compile(r"\bADCT\b|disposi[çc][õo]es\s+constitucionais\s+transit[óo]rias", re.I)
_CITATION = re.compile(
    r"\b(" + "|".join(p for p, _, _ in _TIPOS) + r")\.?\s*(?:n[º°o.]*\s*)?(\d{1,3}(?:\.\d{3})+|\d{1,6})"
    r"(?:\s*/\s*(\d{2,4})|,?\s+de\s+(?:\d{1,2}(?:º|°)?\s+de\s+\w+\s+de\s+)?(\d{4}))?",
    re.I,
)
_CF_QUERY = re.compile(r"\bconstitui[çc][ãa]o(?:\s+(?:federal|da\s+rep[úu]blica))?\b|\bCF\s*(?:/\s*88|de\s+1988)?\b|\bCRFB\b", re.I)


def _tipo_of(word: str) -> Optional[str]:
    w = word.strip().lower()
    for pat, tipo, _ in _TIPOS:
        if re.fullmatch(pat, w, re.I):
            return tipo
    return None


def _senado_rows(tipo: str, number: str, year: Optional[str]) -> list[dict[str, Any]]:
    """The Senado's own register, for acts the catalogue lacks (numbered decrees among them)."""
    sigla = _SIGLA.get(tipo)
    if not sigla:
        return []
    params = {"tipo": sigla, "numero": number}
    if year:
        params["ano"] = year
    try:
        resp = request_with_retry("GET", _SENADO_LIST, params=params, headers=_JSON,
                                  timeout=httpx.Timeout(30.0, connect=10.0))
        docs = (((resp.json() or {}).get("ListaDocumento") or {}).get("documentos") or {}).get("documento") or []
    except (httpx.HTTPError, ValueError):
        return []
    rows = []
    for d in _as_list(docs):
        iso = _br_date(d.get("dataassinatura") or "")
        if not iso or str(d.get("numero")) != number:
            continue
        ementa = str(d.get("ementa") or "")
        rows.append({"urn": f"urn:lex:br:federal:{tipo}:{iso};{number}", "nome": d.get("normaNome"), "tipo": tipo,
                     "numero": number, "assinatura": iso, "apelido": d.get("apelido") or "",
                     "ementa": ementa[:1].upper() + ementa[1:].lower() if ementa.isupper() else ementa})
    return rows


def _catalogue(q: str, *, size: int = 25, year_from: int = 1800, year_to: Optional[int] = None) -> list[dict[str, Any]]:
    params = {"q": q, "anoInicial": str(year_from), "anoFinal": str(year_to or date.today().year),
              "tamanhoPagina": str(max(1, min(size, 100)))}
    try:
        resp = request_with_retry("GET", _SIGEN, params=params, headers=_JSON, timeout=httpx.Timeout(45.0, connect=10.0))
        data = resp.json() or {}
    except (httpx.HTTPError, ValueError) as exc:
        raise SourceUnavailable(f"normas.leg.br catalogue unreachable: {type(exc).__name__}: {exc}") from exc
    return [h.get("content", h) for h in data.get("searchHits") or [] if isinstance(h, dict)]


def _status_of(row: dict[str, Any]) -> Optional[str]:
    if row.get("urnRevogacao"):
        return "revogada"
    for st in row.get("status") or []:
        name = (st or {}).get("nomeSituacao")
        if name:
            return name
    return None


def _nickname(apelido: str) -> str:
    """'LEI-7565-1986-12-19 , Código Brasileiro de Aeronáutica (1986) (CBA)' → the name after the code."""
    parts = [p.strip() for p in (apelido or "").split(",")]
    named = [p for p in parts if p and not re.fullmatch(r"[A-Z]{2,4}-[\dA-Z.\-]+", p)]
    return " / ".join(named)


_BR_ART = re.compile(
    r"^(?:Art\.|Artigo)\s*(?P<n>\d{1,3}(?:\.\d{3})*)(?:\s*[º°o](?![a-zA-Z]))?\.?(?:\s*-\s*(?P<x>[A-Z]{1,2})\b)?"
)
_BR_CONTAINER = re.compile(
    r"^(?:PARTE|LIVRO|T[ÍI]TULO|CAP[ÍI]TULO|SE[ÇC][ÃA]O|SUBSE[ÇC][ÃA]O)\s+(?:[IVXLCDM]+|\d+|[ÚU]NICO|ÚNICA|PRELIMINAR)\b"
    r"|^PARTE\s+(?:GERAL|ESPECIAL)\b|^DISPOSI[ÇC][ÕO]ES\s+(?:GERAIS|FINAIS|TRANSIT[ÓO]RIAS|PRELIMINARES)\b"
)


def _norm_sections(text: str) -> list[dict[str, Any]]:
    """Articles and their containers, keyed the way a Brazilian cites them."""
    marks: list[tuple[int, str, str, str, str]] = []
    pos = 0
    for raw in text.split("\n"):
        line = raw.strip()
        start = pos
        pos += len(raw) + 1
        if not line:
            continue
        m = _BR_ART.match(line)
        if m:
            num, suf = m.group("n"), m.group("x")
            label = f"Art. {num}" + (f"-{suf}" if suf else "")
            key = num.replace(".", "") + (f"-{suf}" if suf else "")
            marks.append((start, label, key, line[:160], "article"))
            continue
        if _BR_CONTAINER.match(line) and len(line) <= 120:
            marks.append((start, line, "", line, "container"))
    secs = []
    for i, (start, label, key, heading, level) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(text)
        secs.append({"label": label, "key": key, "heading": heading, "start": start, "end": end, "level": level,
                     "caption": ""})
    return secs


def _norm_text(page: str) -> str:
    # The compilations are Word exports: drop the document properties and
    # conditional comments that would otherwise open the text.
    page = re.sub(r"<xml>.*?</xml>|<!--.*?-->|<o:p>.*?</o:p>", "", page, flags=re.S | re.I)
    return normalize_lines(html_to_text(page))


def _as_list(v: Any) -> list[Any]:
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def _urn_of(node: Any) -> Optional[str]:
    ident = (node or {}).get("@id") if isinstance(node, dict) else None
    m = re.search(r"urn=(urn:lex:[^@~$\s]+)", ident or "")
    return m.group(1) if m else None


class NormasSource(Source):
    id = "br.normas"
    name = "normas.leg.br — federal legislation (Congresso Nacional / Senado Federal)"
    jurisdictions = ("BR",)
    kinds = ("legislation",)
    modes = ("keyword",)
    languages = ("pt", "en", "fr")
    homepage = "https://normas.leg.br"
    coverage = (
        "Brazilian federal legislation: Constituição (1988) and emendas, leis complementares and ordinárias, "
        "decretos-lei, medidas provisórias, decretos, with revocation status. Search in Portuguese over the "
        "ementa and the act's nickname ('Código Brasileiro de Aeronáutica', 'Código de Defesa do Consumidor', "
        "'proteção de dados pessoais'), or cite it ('Lei 7.565/1986', 'Lei nº 8.078', 'Decreto 5.910/2006', "
        "'CF/88'). Refs are URN LEX ('urn:lex:br:federal:lei:1986-12-19;7565'). Fetch reads the current "
        "consolidated text (Câmara compilation, unofficial; the DOU publication is the official text) cut at "
        "'Art. N' — 'Art. 1.022' = 1022, 'Art. 251-A'; the Constitution also in language='en'/'fr', the ADCT is "
        "its own norm ('ADCT'). "
        "Not covered: ANAC resoluções / RBACs and other infralegal rules, state law. filters: tipo (lei|"
        "lei.complementar|decreto|decreto.lei|medida.provisoria|emenda.constitucional), year_from, year_to."
    )
    probe = {"query": "Código Brasileiro de Aeronáutica", "kind": "legislation",
             "ref": "urn:lex:br:federal:lei:1986-12-19;7565", "section": "Art. 256", "min_chars": 100000}

    def search(self, query, *, kind="any", mode="keyword", limit=10, filters=None):
        if kind == "case":
            return []
        filters = filters or {}
        q = query.strip()
        want_tipo = str(filters.get("tipo") or "").strip().lower() or None
        y_from = int(filters.get("year_from") or 1800)
        y_to = int(filters.get("year_to") or date.today().year)
        hits: list[Hit] = []
        if _URN.match(q):
            return [Hit(ref=self.ref(q), title=q, source=self.id, kind="legislation", url=_NORMAS_PAGE + q,
                        snippet="URN given; fetch to read it.")]
        if _ADCT_QUERY.search(q):
            hits.append(Hit(ref=self.ref(_ADCT_URN), title="Ato das Disposições Constitucionais Transitórias (ADCT)",
                            source=self.id, kind="legislation", url=_NORMAS_PAGE + _ADCT_URN, date="1988-10-05",
                            citation="ADCT", snippet="The ADCT is its own norm; its articles are 'Art. N'."))
        elif _CF_QUERY.search(q) and not _CITATION.search(q):
            hits.append(Hit(ref=self.ref(_CF_URN), title="Constituição da República Federativa do Brasil de 1988",
                            source=self.id, kind="legislation", url=_NORMAS_PAGE + _CF_URN, date="1988-10-05",
                            citation="CF/88", snippet="The Constitution; language='en' or 'fr' for the translations."))
        cit = _CITATION.search(q)
        rows: list[dict[str, Any]]
        if cit:
            tipo = _tipo_of(cit.group(1))
            number = cit.group(2).replace(".", "")
            year = cit.group(3) or cit.group(4)
            if year and len(year) == 2:
                year = ("19" if int(year) > 30 else "20") + year
            rows = [r for r in _catalogue(number, size=50, year_from=y_from, year_to=y_to)
                    if str(r.get("numero")) == number
                    and (not tipo or r.get("tipo") == tipo)
                    and (not year or str(r.get("assinatura", ""))[:4] == year)]
            if not rows and tipo:
                rows = _senado_rows(tipo, number, year)
        else:
            rows = _catalogue(q, size=60, year_from=y_from, year_to=y_to)
            words = [w for w in re.findall(r"\w+", _fold(q)) if len(w) > 2]
            ql = _fold(q).strip('" ')

            def score(r: dict[str, Any]) -> float:
                nick = _fold(r.get("apelido") or "")
                ementa = _fold(r.get("ementa") or "")
                hay = f"{_fold(r.get('nome') or '')} {nick} {ementa}"
                s = sum(1 for w in words if w in hay) / max(1, len(words))
                if ql and ql in nick:
                    s += 2  # the act's own name
                elif ql and ql in ementa:
                    s += 0.5
                if re.match(r"^(altera|acrescenta|da nova redacao|revoga|modifica|prorroga)", ementa):
                    s -= 0.6  # an amending act ranks under the act it amends
                if r.get("urnRevogacao"):
                    s -= 0.3
                return s

            rows.sort(key=score, reverse=True)
        if want_tipo:
            rows = [r for r in rows if r.get("tipo") == want_tipo]
        seen = {h.ref for h in hits}
        for r in rows:
            urn = r.get("urn")
            if not urn or self.ref(urn) in seen:
                continue
            seen.add(self.ref(urn))
            nick = _nickname(r.get("apelido") or "")
            nome = r.get("nome") or urn
            hits.append(Hit(
                ref=self.ref(urn), title=f"{nome} — {nick}" if nick else nome, source=self.id, kind="legislation",
                url=_NORMAS_PAGE + urn, date=r.get("assinatura"), status=_status_of(r), citation=nome,
                snippet=" ".join(str(r.get("ementa") or "").split())[:400],
                extra={k: v for k, v in {"revoked_by": r.get("urnRevogacao"), "tipo": r.get("tipo")}.items() if v},
            ))
            if len(hits) >= limit:
                break
        return hits[:limit]

    def fetch(self, native_id, *, language=None):
        urn = native_id.strip()
        if not _URN.match(urn):
            hits = self.search(urn, limit=1)
            if not hits or not _URN.match(hits[0].ref.partition(":")[2]):
                raise ValueError("br.normas refs are URN LEX ('urn:lex:br:federal:lei:1986-12-19;7565') or a "
                                 "citation ('Lei 7.565/1986'); take them from legal_search")
            urn = hits[0].ref.partition(":")[2]
        try:
            resp = request_with_retry("GET", _NORMAS, params={"urn": urn, "tipo_documento": "maior-detalhe"},
                                      headers=_JSON, timeout=_LONG)
            record = resp.json() or {}
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (400, 404):
                raise ValueError(f"normas.leg.br has no norm {urn}") from exc
            raise SourceUnavailable(f"normas.leg.br unreachable: {exc}") from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise SourceUnavailable(f"normas.leg.br unreachable: {type(exc).__name__}: {exc}") from exc
        if not record:
            raise ValueError(f"normas.leg.br has no norm {urn}")
        encs = [e for e in _as_list(record.get("encoding")) if isinstance(e, dict) and e.get("contentUrl")]
        lang = (language or "pt").lower()[:2]
        tongue = {"en": "Inglês", "fr": "Francês"}.get(lang)

        def pick() -> Optional[dict[str, Any]]:
            if tongue:
                for e in encs:
                    if tongue in (e.get("name") or ""):
                        return e
            for version in ("Current", "Intermediate", "Original"):
                cands = [e for e in encs if e.get("version") == version and "Traduzida" not in (e.get("name") or "")]
                if cands:
                    return cands[-1] if version == "Intermediate" else cands[0]
            return encs[0] if encs else None

        enc = pick()
        translations = sorted({t for e in encs for t, word in (("en", "Inglês"), ("fr", "Francês"))
                               if word in (e.get("name") or "")})
        text = ""
        if enc:
            url = re.sub(r"/api/binario/", "/api/public/binario/", enc["contentUrl"])
            try:
                page = request_with_retry("GET", url, headers=_UA, timeout=_LONG)
                text = _norm_text(page.content.decode("utf-8", errors="replace"))
            except httpx.HTTPError as exc:
                raise SourceUnavailable(f"normas.leg.br text unreachable: {type(exc).__name__}: {exc}") from exc
        repealed_by = [u for u in (_urn_of(n) for n in _as_list((record.get("@reverse") or {}).get("legislationRepeals"))) if u]
        nicknames = [n for n in _as_list(record.get("alternateName")) if n and not re.fullmatch(r"[A-Z]{2,4}-[\dA-Z.\-]+", n)]
        official = None
        for e in encs:
            base = e.get("isBasedOn") or {}
            if e.get("version") == "Original" and base.get("name"):
                official = base["name"]
        version = (enc or {}).get("version")
        meta = {k: v for k, v in {
            "urn": urn,
            "citation": record.get("headline") or record.get("name"),
            "nickname": " / ".join(nicknames) or None,
            "ementa": record.get("abstract"),
            "type": record.get("legislationType"),
            "date": record.get("legislationDate"),
            "published": record.get("datePublished"),
            "official_publication": official,
            "text_version": (enc or {}).get("name"),
            "legal_value": ("consolidated text compiled by the Câmara dos Deputados — unofficial; the official "
                            "text is the DOU publication" if version == "Current" else
                            "the text as published" if version == "Original" else None),
            "status": "revogada" if repealed_by else None,
            "repealed_by": repealed_by or None,
            "translations": translations or None,
            "license": "CC BY 4.0 (normas.leg.br)",
        }.items() if v}
        if not text:
            meta["no_text_reason"] = "normas.leg.br lists no text file for this norm"
        title = record.get("headline") or record.get("name") or urn
        if meta.get("nickname"):
            title = f"{title} ({meta['nickname']})"
        doc_lang = lang if tongue and enc and tongue in (enc.get("name") or "") else "pt"
        return LegalDoc(
            ref=self.ref(urn), title=title, source=self.id, text=text, url=_NORMAS_PAGE + urn, kind="legislation",
            language=doc_lang, metadata=meta,
            sections=(_norm_sections(text) or None) if doc_lang == "pt" else None,
        )


# ======================================================================= STF

_STF = "https://jurisprudencia.stf.jus.br/api/search/search"
_STF_PAGE = "https://jurisprudencia.stf.jus.br/pages/search/{id}/false"
_STF_BASES = {"acordaos": "acórdão", "decisoes": "decisão monocrática", "sumulas": "súmula",
              "informativos": "Informativo", "novo_informativo": "Informativo"}
_STF_ALIASES = {"acordao": "acordaos", "acórdão": "acordaos", "acórdãos": "acordaos", "decisao": "decisoes",
                "decisão": "decisoes", "monocratica": "decisoes", "sumula": "sumulas", "súmula": "sumulas",
                "súmulas": "sumulas", "informativo": "novo_informativo"}
_STF_LIST = ["id", "titulo", "base", "julgamento_data", "publicacao_data", "orgao_julgador", "relator_processo_nome",
             "relator_acordao_nome", "ementa_texto", "documental_tese_texto", "documental_tese_tema_texto",
             "processo_classe_processual_unificada_extenso", "procedencia_geografica_uf_sigla",
             "is_repercussao_geral", "inteiro_teor_url", "sumula_texto"]
_STF_FIELDS = ["titulo^6", "ementa_texto^3", "documental_tese_texto^3", "documental_indexacao_texto^2",
               "sumula_texto^3", "inteiro_teor_texto", "partes_lista_texto", "acordao_ata"]
_STF_PROC = re.compile(
    r"^\s*(RE|ARE|AI|ADI|ADC|ADO|ADPF|HC|RHC|MS|RMS|MI|Rcl|AP|Inq|ACO|AO|Pet|SL|SS|STA|STP|IF|AR|ExtTesta|Ext|"
    r"PPE|CC|AC|EP|RvC)\s*n?[º°.]?\s*(\d{1,3}(?:\.\d{3})+|\d{1,7})\b", re.I)
_STF_SUMULA = re.compile(r"^\s*s[úu]mula\s+(vinculante\s+)?(?:n[º°.]?\s*)?(\d{1,4})\s*$", re.I)


def _stf_post(body: dict[str, Any]) -> dict[str, Any]:
    try:
        resp = request_with_retry("POST", _STF, json_body=body, headers={**_JSON, "Content-Type": "application/json"},
                                  timeout=httpx.Timeout(45.0, connect=10.0))
        data = resp.json() or {}
    except (httpx.HTTPError, ValueError) as exc:
        raise SourceUnavailable(f"STF jurisprudence search unreachable: {type(exc).__name__}: {exc}") from exc
    return (data.get("result") or data).get("hits") or {}


def _stf_date(v: Any) -> Optional[str]:
    s = str(v or "")[:10]
    return s if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s) else None


def _stf_citation(s: dict[str, Any]) -> str:
    rel = s.get("relator_acordao_nome") or s.get("relator_processo_nome")
    d = _stf_date(s.get("julgamento_data"))
    parts = [s.get("titulo") or ""]
    if rel:
        parts.append(f"Rel. Min. {rel.title()}")
    if s.get("orgao_julgador"):
        parts.append(s["orgao_julgador"])
    if d:
        parts.append(f"j. {d[8:10]}/{d[5:7]}/{d[:4]}")
    return ", ".join(p for p in parts if p)


class StfSource(Source):
    id = "br.stf"
    name = "STF — Supremo Tribunal Federal, jurisprudência (jurisprudencia.stf.jus.br)"
    jurisdictions = ("BR",)
    kinds = ("case",)
    modes = ("keyword", "fulltext")
    languages = ("pt",)
    homepage = "https://jurisprudencia.stf.jus.br"
    coverage = (
        "Brazil's Supreme Federal Court: acórdãos (~373K, with inteiro teor), decisões monocráticas (~760K), "
        "súmulas and súmulas vinculantes, and the Informativo, current to the week. Full-text search in "
        "Portuguese ranked by relevance over ementa, tese, indexação and inteiro teor; quote a phrase "
        "('\"Convenção de Montreal\" indenização'), +/- and | work. A case number finds the case ('RE 636331', "
        "'ADI 2794'); 'Súmula Vinculante 13'. Refs are STF ids ('sjur369618'). Fetch gives ementa, tese, decision "
        "and inteiro teor; section='Ementa' / 'Tese' / 'Inteiro teor'. filters: base (acordaos|decisoes|sumulas|"
        "informativo; default acordaos+sumulas), year_from, year_to, repercussao_geral (true)."
    )
    probe = {"query": "\"Convenção de Montreal\" indenização", "kind": "case", "ref": "sjur485006",
             "section": "Ementa", "min_chars": 1500}

    def search(self, query, *, kind="any", mode="keyword", limit=10, filters=None):
        if kind == "legislation":
            return []
        filters = filters or {}
        q = query.strip()
        base = filters.get("base")
        bases = [base] if isinstance(base, str) else list(base or [])
        bases = [_STF_ALIASES.get(str(b).lower(), str(b).lower()) for b in bases] or ["acordaos", "sumulas"]
        if "novo_informativo" in bases:
            bases.append("informativos")
        flt: list[dict[str, Any]] = [{"terms": {"base": bases}}]
        rng = {}
        if filters.get("year_from"):
            rng["gte"] = f"{int(filters['year_from'])}-01-01"
        if filters.get("year_to"):
            rng["lte"] = f"{int(filters['year_to'])}-12-31"
        if rng:
            flt.append({"range": {"julgamento_data": rng}})
        if str(filters.get("repercussao_geral") or "").lower() in ("1", "true", "yes"):
            flt.append({"term": {"is_repercussao_geral": True}})
        proc = _STF_PROC.match(q)
        sum_m = _STF_SUMULA.match(q)
        if proc and len(q) <= len(proc.group(0)) + 12:
            num = proc.group(2).replace(".", "")
            must: dict[str, Any] = {"match_phrase": {"titulo": f"{proc.group(1)} {num}"}}
            flt = [f for f in flt if "terms" not in f]
        elif sum_m:
            must = {"match_phrase": {"titulo": f"Súmula {'Vinculante ' if sum_m.group(1) else ''}{sum_m.group(2)}"}}
            flt = [{"terms": {"base": ["sumulas"]}}]
        else:
            words = re.findall(r"\w+", q)
            must = {"simple_query_string": {
                "query": q, "fields": _STF_FIELDS,
                "default_operator": "and" if len(words) <= 4 else "or",
                **({} if len(words) <= 4 else {"minimum_should_match": "75%"}),
            }}
        body = {
            "query": {"bool": {"must": [must], "filter": flt}},
            "size": max(1, min(limit, 30)),
            "_source": _STF_LIST,
            "highlight": {"fields": {"ementa_texto": {"fragment_size": 220, "number_of_fragments": 2},
                                     "inteiro_teor_texto": {"fragment_size": 220, "number_of_fragments": 1}}},
        }
        if proc or sum_m:
            body["sort"] = [{"julgamento_data": {"order": "desc"}}]
        hits = []
        for x in _stf_post(body).get("hits") or []:
            s = x.get("_source") or {}
            sid = x.get("_id") or s.get("id")
            if not sid:
                continue
            hl = x.get("highlight") or {}
            frag = " … ".join(hl.get("ementa_texto") or hl.get("inteiro_teor_texto") or [])
            snippet = re.sub(r"</?em>", "", frag) or s.get("ementa_texto") or s.get("sumula_texto") or ""
            what = _STF_BASES.get(s.get("base") or "", s.get("base"))
            hits.append(Hit(
                ref=self.ref(sid), title=f"{s.get('titulo') or sid} ({what})", source=self.id, kind="case",
                url=_STF_PAGE.format(id=sid), date=_stf_date(s.get("julgamento_data")), citation=_stf_citation(s),
                snippet=" ".join(snippet.split())[:500],
                extra={k: v for k, v in {
                    "base": s.get("base"), "court": "Supremo Tribunal Federal",
                    "panel": s.get("orgao_julgador"),
                    "tese": " ".join(str(s.get("documental_tese_texto") or "").split())[:400] or None,
                    "tema": " ".join(str(s.get("documental_tese_tema_texto") or "").split())[:200] or None,
                    "repercussao_geral": True if s.get("is_repercussao_geral") else None,
                }.items() if v},
                score=x.get("_score"),
            ))
        if proc or sum_m:
            # A case number names the court's judgment first, then its monocratic orders.
            rank = {"acordaos": 0, "sumulas": 1, "novo_informativo": 2, "informativos": 2, "decisoes": 3}
            hits.sort(key=lambda h: rank.get(h.extra.get("base") or "", 4))
        return hits[:limit]

    def fetch(self, native_id, *, language=None):
        sid = native_id.strip()
        if not re.fullmatch(r"[a-z_]*\d+", sid):
            hits = self.search(sid, limit=1)
            if not hits:
                raise ValueError("br.stf refs are STF ids ('sjur369618') or a case number ('RE 636331')")
            sid = hits[0].ref.partition(":")[2]
        found = _stf_post({"query": {"ids": {"values": [sid]}}, "size": 1}).get("hits") or []
        if not found:
            raise ValueError(f"the STF has no document {sid}")
        s = found[0].get("_source") or {}
        blocks: list[tuple[str, str]] = []

        def add(label: str, value: Any) -> None:
            if isinstance(value, list):
                value = "\n".join(str(v) for v in value if v and str(v).strip() not in ("LEG-",))
            v = normalize_lines(_html.unescape(str(value or "")).replace("\r", ""))
            if v.strip() and v.strip() not in ("LEG-",):
                blocks.append((label, v.strip()))

        add("Ementa", s.get("ementa_texto"))
        add("Súmula", s.get("sumula_texto"))
        add("Tese", s.get("documental_tese_texto"))
        add("Tema", s.get("documental_tese_tema_texto"))
        add("Decisão", s.get("acordao_ata") or s.get("decisao_texto"))
        add("Indexação", s.get("documental_indexacao_texto"))
        add("Legislação citada", s.get("documental_legislacao_citada_texto"))
        add("Jurisprudência citada", s.get("documental_jurisprudencia_citada_texto"))
        add("Observação", s.get("documental_observacao_texto"))
        add("Partes", s.get("partes_lista_texto"))
        it = s.get("inteiro_teor_texto")
        it_note = None
        if not it and s.get("inteiro_teor_url"):
            it_note = "inteiro teor not in the search index; read it at inteiro_teor_url"
        add("Inteiro teor", it)
        if not blocks:
            # Informativo entries and other bases carry their text in their own fields.
            for k, v in s.items():
                if k.endswith("_texto") and isinstance(v, str) and len(v) > 200:
                    add(k.replace("_texto", "").replace("_", " ").capitalize(), v)
        head = [s.get("titulo") or sid, _stf_citation(s)]
        if s.get("processo_classe_processual_unificada_extenso"):
            head.append(s["processo_classe_processual_unificada_extenso"])
        if s.get("documental_publicacao_lista_texto"):
            head.append(f"Publicação: {' '.join(str(s['documental_publicacao_lista_texto']).split())}")
        text_parts = ["\n".join(h for h in head if h)]
        sections = []
        offset = len(text_parts[0]) + 2
        for label, body in blocks:
            chunk = f"{label.upper()}\n{body}"
            sections.append({"label": label, "key": _fold(label).replace(" ", "-"), "heading": label,
                             "start": offset, "end": offset + len(chunk), "level": "para", "caption": ""})
            text_parts.append(chunk)
            offset += len(chunk) + 2
        text = "\n\n".join(text_parts)
        meta = {k: v for k, v in {
            "citation": _stf_citation(s), "court": "Supremo Tribunal Federal", "panel": s.get("orgao_julgador"),
            "date": _stf_date(s.get("julgamento_data")), "published": _stf_date(s.get("publicacao_data")),
            "rapporteur": s.get("relator_acordao_nome") or s.get("relator_processo_nome"),
            "base": s.get("base"), "repercussao_geral": True if s.get("is_repercussao_geral") else None,
            "inteiro_teor_url": s.get("inteiro_teor_url"), "inteiro_teor_note": it_note,
            "docket": s.get("acompanhamento_processual_url"),
        }.items() if v}
        return LegalDoc(
            ref=self.ref(sid), title=s.get("titulo") or sid, source=self.id, text=text, url=_STF_PAGE.format(id=sid),
            kind="case", language="pt", metadata=meta, sections=sections or None, ttl=30 * 24 * 3600,
        )


# ======================================================================= STJ

_SCON = "https://scon.stj.jus.br/SCON/pesquisar.jsp"
_SCON_IT = "https://scon.stj.jus.br/SCON/GetInteiroTeorDoAcordao"
_STJ_BASES = {"acordaos": "ACOR", "acor": "ACOR", "sumulas": "SUMU", "sumu": "SUMU", "decisoes": "DTXT",
              "dtxt": "DTXT", "monocraticas": "DTXT"}


def _scon_get(params: dict[str, str]) -> str:
    # SCON reads ISO-8859-1: an accented word sent as UTF-8 matches nothing.
    qs = "&".join(f"{k}={quote(v, safe='', encoding='latin-1', errors='replace')}" for k, v in params.items())
    try:
        resp = request_with_retry("GET", f"{_SCON}?{qs}", headers=_UA, timeout=httpx.Timeout(60.0, connect=10.0))
    except httpx.HTTPError as exc:
        raise SourceUnavailable(f"STJ SCON unreachable: {type(exc).__name__}: {exc}") from exc
    return resp.content.decode("latin-1", errors="replace")


def _scon_query(base: str, livre: str, size: int = 10) -> str:
    # Without the search page's own paging and "O" fields SCON answers with its
    # empty form, whatever the query.
    return _scon_get({"b": base, "livre": livre, "p": "true", "tp": "T", "i": "1", "l": str(size),
                      "numDocsPagina": str(size), "O": "JT"})


def _scon_docs(page: str) -> tuple[list[dict[str, Any]], Optional[int]]:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(page, "lxml")
    total = None
    n = soup.select_one(".clsNumDocumento")
    if n:
        m = re.search(r"de\s+([\d.]+)", n.get_text(" "))
        total = int(m.group(1).replace(".", "")) if m else None
    docs = []
    for d in soup.select("div.documento"):
        rec: dict[str, Any] = {}
        ident = d.select_one(".clsIdentificacaoDocumento")
        rec["ident"] = " ".join(ident.get_text(" ").split()) if ident else ""
        for a in d.find_all("a", href=True):
            m = re.search(r"num_registro=(\d+)&dt_publicacao=([\d/]+)", a["href"])
            if m:
                rec["registro"], rec["dt_publicacao"] = m.group(1), m.group(2)
        cod = re.search(r"livre\"\s+value=\"(\d+)\s+inpath\(CDOC\)", str(d)) or re.search(r"COD_DOC_JURISP:\s*(\d+)", str(d))
        rec["cod"] = cod.group(1) if cod else None
        ta = d.select_one("textarea.textareaSemformatacao")
        if ta:
            rec["ementa_plain"] = ta.get_text().strip()
        for par in d.select(".paragrafoBRS"):
            t = par.select_one(".docTitulo")
            v = par.select_one(".docTexto")
            if t and v:
                for br in v.find_all("br"):
                    br.replace_with("\n")
                rec.setdefault("fields", {})[" ".join(t.get_text(" ").split())] = normalize_lines(v.get_text("\n"))
        if rec.get("cod") or rec.get("ident"):
            docs.append(rec)
    return docs, total


def _stj_citation(rec: dict[str, Any]) -> Optional[str]:
    m = re.search(r"\(([A-Z][^()]*?(?:julgado em|DJ)[^()]*)\)\s*$", rec.get("ementa_plain") or "")
    return m.group(1).strip() if m else None


def _stj_process(rec: dict[str, Any]) -> str:
    """'EDcl no AREsp 3088676 / SP — EMBARGOS DE DECLARAÇÃO … — 2025/0421151-2' from the Processo field."""
    lines = [x.strip() for x in ((rec.get("fields") or {}).get("Processo") or rec.get("ident") or "").split("\n")]
    return " — ".join(x for x in lines if x)


def _stj_title(rec: dict[str, Any]) -> str:
    cit = _stj_citation(rec)
    if cit:
        return cit.split(", relator")[0].split(", Rel.")[0].strip()
    lines = [x.strip() for x in ((rec.get("fields") or {}).get("Processo") or "").split("\n") if x.strip()]
    if lines and re.fullmatch(r"(?:AgInt|AgRg|EDcl|EREsp|AgInt nos EDcl)\s+n[oa]s?", lines[0]) and len(lines) > 1:
        return f"{lines[0]} {lines[1]}"
    return lines[0] if lines else (rec.get("ident") or rec.get("cod") or "STJ")


class StjSource(Source):
    id = "br.stj"
    name = "STJ — Superior Tribunal de Justiça, jurisprudência (SCON, scon.stj.jus.br)"
    jurisdictions = ("BR",)
    kinds = ("case",)
    modes = ("keyword", "fulltext")
    languages = ("pt",)
    homepage = "https://scon.stj.jus.br/SCON/"
    coverage = (
        "Brazil's Superior Court of Justice (federal law, consumer and civil liability, air transport): "
        "acórdãos of every year with ementa, relator, turma and the STJ's citation line, newest first; "
        "SCON syntax in Portuguese — words, \"phrases\", e (and), ou (or), adj (adjacent): '\"transporte aéreo\" e "
        "atraso e \"dano moral\"', 'Convenção adj Montreal'. A case number works ('AREsp 3088676', 'REsp "
        "1842066'). Fetch adds the inteiro teor (the court's PDF); section='Ementa' / 'Acórdão' / 'Inteiro "
        "teor'. filters: base (acordaos|sumulas|decisoes)."
    )
    probe = {"query": "\"Convenção de Montreal\" e carga", "kind": "case", "ref": "2935628", "section": "Ementa",
             "min_chars": 3000}

    def search(self, query, *, kind="any", mode="keyword", limit=10, filters=None):
        if kind == "legislation":
            return []
        filters = filters or {}
        b = _STJ_BASES.get(str(filters.get("base") or "acordaos").lower(), "ACOR")
        docs, total = _scon_docs(_scon_query(b, query.strip(), max(1, min(limit, 50))))
        hits = []
        for rec in docs:
            f = rec.get("fields") or {}
            title = _stj_title(rec)
            ementa = f.get("Ementa") or rec.get("ementa_plain") or f.get("Enunciado") or ""
            if not rec.get("cod"):
                continue
            hits.append(Hit(
                ref=self.ref(rec["cod"]), title=title, source=self.id, kind="case", url=f"{_SCON}?b={b}&p=true&livre="
                + quote(f"{rec['cod']} inpath(CDOC)"), date=_br_date(f.get("Data do Julgamento") or ""),
                citation=_stj_citation(rec) or rec.get("ident"), snippet=" ".join(ementa.split())[:500],
                extra={k: v for k, v in {
                    "court": "Superior Tribunal de Justiça", "rapporteur": f.get("Relator"),
                    "panel": f.get("Órgão Julgador"), "published": f.get("Data da Publicação/Fonte"),
                    "total_found": total,
                }.items() if v},
            ))
        return hits[:limit]

    def fetch(self, native_id, *, language=None):
        cod = native_id.strip()
        if not cod.isdigit():
            hits = self.search(cod, limit=1)
            if not hits:
                raise ValueError("br.stj refs are SCON document numbers ('2935628'); take them from legal_search")
            cod = hits[0].ref.partition(":")[2]
        docs: list[dict[str, Any]] = []
        for b in ("ACOR", "SUMU", "DTXT"):
            docs, _ = _scon_docs(_scon_query(b, f"{cod} inpath(CDOC)", 1))
            if docs:
                break
        if not docs:
            raise ValueError(f"SCON has no document {cod}")
        rec = docs[0]
        f = rec.get("fields") or {}
        order = ["Ementa", "Enunciado", "Acórdão", "Tese Jurídica", "Notas", "Informações Complementares à Ementa",
                 "Referência Legislativa", "Jurisprudência Citada", "Veja", "Sucessivos"]
        blocks = [(k, f[k]) for k in order if f.get(k)]
        blocks += [(k, v) for k, v in f.items() if k not in order and k not in (
            "Processo", "Relator", "Órgão Julgador", "Data do Julgamento", "Data da Publicação/Fonte") and v]
        it_text = ""
        it_url = None
        if rec.get("registro") and rec.get("dt_publicacao"):
            it_url = f"{_SCON_IT}?num_registro={rec['registro']}&dt_publicacao={rec['dt_publicacao']}"
            try:
                r = request_with_retry("GET", it_url, headers=_UA, timeout=httpx.Timeout(90.0, connect=10.0))
                if r.content.startswith(b"%PDF"):
                    it_text = bytes_to_text(r.content, "application/pdf", name_hint="inteiro_teor.pdf")
            except httpx.HTTPError:
                it_text = ""
        if it_text.strip():
            blocks.append(("Inteiro teor", it_text))
        head = "\n".join(x for x in [
            _stj_process(rec),
            f"Relator: {f['Relator']}" if f.get("Relator") else "",
            f"Órgão julgador: {f['Órgão Julgador']}" if f.get("Órgão Julgador") else "",
            f"Julgamento: {f['Data do Julgamento']}" if f.get("Data do Julgamento") else "",
            f"Publicação: {f['Data da Publicação/Fonte']}" if f.get("Data da Publicação/Fonte") else "",
        ] if x)
        parts = [head]
        sections = []
        offset = len(head) + 2
        for label, body in blocks:
            chunk = f"{label.upper()}\n{normalize_lines(body).strip()}"
            sections.append({"label": label, "key": _fold(label).replace(" ", "-"), "heading": label,
                             "start": offset, "end": offset + len(chunk), "level": "para", "caption": ""})
            parts.append(chunk)
            offset += len(chunk) + 2
        meta = {k: v for k, v in {
            "citation": _stj_citation(rec) or rec.get("ident"), "court": "Superior Tribunal de Justiça",
            "panel": f.get("Órgão Julgador"), "rapporteur": f.get("Relator"),
            "date": _br_date(f.get("Data do Julgamento") or ""), "published": f.get("Data da Publicação/Fonte"),
            "inteiro_teor_url": it_url,
            "inteiro_teor_note": None if it_text.strip() else "inteiro teor not available from SCON for this document",
        }.items() if v}
        title = _stj_title(rec)
        return LegalDoc(
            ref=self.ref(cod), title=title, source=self.id, text="\n\n".join(parts),
            url=f"{_SCON}?b=ACOR&p=true&livre=" + quote(f"{cod} inpath(CDOC)"), kind="case", language="pt",
            metadata=meta, sections=sections or None, ttl=30 * 24 * 3600,
        )


SOURCES = [NormasSource(), StfSource(), StjSource()]
