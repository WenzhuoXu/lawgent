# CLAUDE.md — project guidance for Claude Code

Project-level rules. Loaded into every Claude Code session in this repo.

## Identity & scope

`legal_helper` is a **Legal AI Helper**. Default jurisdictional focus is **PRC (China) law**; US and EU are supported as comparative jurisdictions. Aviation is **one of several domain packs** (currently the only populated one); never treat aviation as the whole product.

When the user does not specify a domain pack, behave as a general legal assistant. Surface aviation-only content only when the `aviation` pack is active: pinned in `active_domain_packs` (settings, a project, `--domain-pack`) or loaded by the author with `load_pack` because the request falls in the domain. There is no keyword auto-detection.

## Environment

Always run repo commands inside the `llm` conda env:

```
conda activate llm
```

Both Python and Node toolchains live in this env. External MCP servers and `pip` / `npx` installs must target the same env:

```
conda run -n llm pip install -r requirements.txt
conda run -n llm npx -y eurlex-mcp-server   # node MCPs
```

**Every deck is made by ppt-master.** See **External procedural skills** and
**Document, deck and diagram production**; there is no in-tree deck writer.

**Diagrams outside a deck are drawn by Graphviz, not a browser.** `dot`
(≥2.43, `/usr/bin/dot`, resolved through `documents/graph_layout.find_engine()`)
draws every Mermaid `flowchart` / `graph` / `mindmap` picture that
`render_flowchart_image` makes, in an installed CJK face
(`graph_layout.cjk_font_family()`). Mermaid is the authoring syntax, parsed in
`documents/diagrams.py`; mermaid-cli (`mmdc`, which needs Node and Chrome)
draws only the other Mermaid types, so a missing one degrades sequence or gantt
diagrams, never a process map. A diagram on a slide is not drawn here at all:
ppt-master draws it inside the deck.

Optional: `d2` (MPL-2.0, `conda install -n llm d2`) for structure charts with
nested containers, which is the one arrangement Graphviz clusters do not match
for readability. `graph_layout.unresolvable_render_binaries()` names whatever is
missing, and `serve` prints it at startup — a missing render binary is
otherwise silent until a diagram simply never appears.

```
conda run -n llm npm i @mermaid-js/mermaid-cli --save-dev --ignore-scripts
```

**Never invoke a Node CLI by its shebang.** `node_modules/.bin/mmdc` is a JS
file with `#!/usr/bin/env node`, so the *launching* process's PATH decides
whether it runs. A server started by an absolute interpreter path never gets
the env's `bin/` on PATH, and every Mermaid render in the running server failed
with exit 127 for that reason. `writers/_node.find_node()` exists for exactly
this; `diagrams.resolve_mermaid_cli()` applies it, invoking
`node <mermaid-cli/src/cli.js>` with Node's directory prepended to the child's
PATH. A missing interpreter raises `MermaidNotInstalled`, not `RuntimeError`,
because callers fall back on the former and the latter made the degraded path
unreachable.

**`ppt-master` is an external skill, not a package.** It is driven from a
configured skill root (`~/.claude/skills` by default) and is deliberately **not
vendored** (the skill folder is 83 MB / 13k files, ≈250 MB with history, and
its `attribution_guard.py` fails closed on any modification, so it must stay an
intact official distribution). The skill is the repository's
`skills/ppt-master/` folder, not the repository root — cloning straight into
`~/.claude/skills/ppt-master` puts the wrong directory at the discovery path.
Clone it elsewhere, keep `.git` for updates, and link the skill folder in;
discovery resolves the link:

```
git clone https://github.com/hugohe3/ppt-master ~/src/ppt-master
ln -s ~/src/ppt-master/skills/ppt-master ~/.claude/skills/ppt-master
conda run -n llm pip install --dry-run --report /tmp/r.json -r ~/src/ppt-master/requirements.txt  # install only what is additive
conda run -n llm python ~/.claude/skills/ppt-master/scripts/attribution_guard.py              # exit 0 = intact
# update: git -C ~/src/ppt-master pull, then re-run the guard
# optional: its visual-review stage wants a browser
conda run -n llm pip install playwright && conda run -n llm python -m playwright install chromium
```

`google-genai` (its Gemini image backend only) is left out of the `llm` env:
it would upgrade `pydantic`, `websockets` and `google-auth` under the harness.
Its narration stage needs `ffmpeg`/`ffprobe`, which the host does not have.

`LEGAL_HELPER_SKILL_ROOTS` (`os.pathsep`-separated) replaces the external
roots only; this package is always searched first. See **External procedural
skills**.

Legal sources of every jurisdiction (国家法律法规数据库, PKULaw, EUR-Lex, eCFR, Federal Register, GovInfo, CourtListener, …) are adapters of the **research layer** in `legal_helper/research/`, not MCP servers — no install needed beyond `requirements.txt`. See **Legal research layer**.

The PKULaw MCP is **remote HTTP**, no install needed — set `PKULAW_API_TOKEN` in `legal_helper/api_key` (or `.env`).
It is sent as `Authorization: Bearer …`; the token comes from mcp.pkulaw.com →
控制台 → 应用管理 → 创建应用. The gateway stopped honouring the old WSO2 `apikey`
key by 2026-10-27 (401 "Missing Credentials" on every sub-service). Claude Code
cannot see the key file, so the same entries carry
`"headersHelper": "python3 scripts/mcp_headers.py"`, which reads it; a
`${VAR:-default}` in `.mcp.json` expands the same way in the registry as in
Claude Code.

**stdio MCP commands stay bare in `.mcp.json`.** `registry.resolve_command()`
resolves them at launch: `python` / `python3` → `sys.executable` (so an in-tree
server always runs under the same interpreter, and therefore the same deps, as
the harness), everything else → `PATH`, then the conda bin dirs. Do **not**
hardcode absolute paths in `.mcp.json` — that was the previous bug in reverse.
`LEGAL_HELPER_MCP_ENV` (default `llm`) names the env to search; an
unresolvable command produces a named error from `unresolvable_stdio_specs()`
instead of a spawned-and-dead child reporting `CONNECTION_CLOSED`.
Claude Code does not use that resolver: started outside the env (the VS Code
extension), it found no `npx` and ran `python` as base Anaconda, which has no
`mcp`. On such a machine, give it local-scope copies of the two stdio entries.
Local scope takes precedence over the project entries and lives in
`~/.claude.json`, never in the repo:
`claude mcp add-json --scope local eurlex '{"command":"<env>/bin/npx","args":["-y","eurlex-mcp-server"],"env":{"PATH":"<env>/bin:/usr/bin:/bin"}}'`,
and `ccar_aviation` with `<env>/bin/python` plus `PYTHONPATH=<repo>`.
`claude mcp list` then warns of "conflicting scopes"; for stdio servers that is
expected.

## Repo anatomy

- `legal_helper/skills/<name>/` — generic, domain-agnostic legal methods. Each is a `SKILL.md` (<100 lines), plus `references/` (deep prose read on demand) and `resources/` (presets and output templates) where the method needs them.
- `legal_helper/domains/<pack>/` — domain packs. Each is `pack.yaml` + `playbook.md` + `research_sources.md` (the domain's source routing) + `references/` + `overlays/<skill>.md` (per-skill aviation deltas).
- `legal_helper/playbook/general_playbook.md` — PRC-first global defaults, inlined for every legal author and specialist.
- `legal_helper/workflow.py` — the author loop (`WorkflowExecutor.stream`), the author's tool surface and the audit-then-reveal citation check; `multi_agent.py` (the `run_workflow` tool and its specialists), `agent.py` (`SkillAgent`: the specialist and external-procedure runtime), `authoring.py` (the author's system prompt), `answer_contract.py` (the one output contract), `answer_lint.py` (deterministic answer clean-up), `tool_exposure.py` (which tools wait behind tool search), `turn_context.py` (the per-turn state a tool reads: digest, attachments, cancel signal, run record, the turn's settings).
- `legal_helper/claude_code/` — provider `claude_code`: the turn runs inside Claude Code (Agent SDK) on the claude.ai subscription. See **Claude Code as the engine**.
- `legal_helper/research/` — the legal research layer: `legal_sources` / `legal_search` / `legal_fetch` over one adapter per database (`research/sources/<code>.py`), the multilingual provision index (`sections.py`), text conversion (`textify.py`), keyword/semantic ranking (`semantic.py`), the fetched-document cache (`store.py`) and the live source probe (`health.py`). See **Legal research layer**.
- `legal_helper/connectors/` — the aviation pack's regulator tools (CAAC corpus, FAA DRS, EASA, ECAA) and `base.py`, the shared HTTP plumbing (retries, TTL cache) the research sources use too.
- `legal_helper/mcp/` — external MCP boundary. HTTP servers become plain function tools (`tools/mcp_tools.py`): the nine PKULaw sub-services in `.mcp.json`, for specialists and the citation audit. The stdio entries — EUR-Lex and the in-tree `ccar_aviation` server — serve external MCP clients (a Claude Code session in this repo); the harness reaches those sources through the research layer.
- `legal_helper/citations/` — eyecite-backed `extract` / `validate`, PRC and EU regex, grounding (`ground_answer`: fetch the cited source, round-trip the quotes), provenance tags, the verification report and log, format conversion, and the failure taxonomy (`trajectory.py`).
- `legal_helper/documents/` — the deliverable layer. `office.py` (inspect / extract / guarded edit), `redline.py` (w:ins/w:del), `pdf.py`, `graph_layout.py` (CJK text measurement + the Graphviz / d2 render binaries), `diagrams.py` (Mermaid parsed and drawn by Graphviz; mermaid-cli for other types), `quality.py` (deterministic output checks), `contact_sheet.py`, `soffice.py` (headless LibreOffice under a per-call profile), `lineage.py`, `review_fonts.py` + `review_fonts.conf` (GB-font stand-ins for review renders), and `writers/` — the DOCX, PDF and XLSX writers with their shared Markdown front end (`writers/_markdown.py`) and language rules (`writers/_text.py`). Decks are made by `tools/decks.create_deck` (ppt-master), never by an in-tree writer.
- `legal_helper/learning/` — practice memory: notes learned from the user's past work (`store.py`), their per-request selection (`select.py`), the export of what happened since the last run (`export.py`) and the daily run that rewrites the notes and the front page (`daily.py`). See **Practice memory**.
- `legal_helper/rag/` — local bge-m3 embeddings + Qdrant (embedded) + legal-aware hierarchical chunker. The embedder and reranker load per search and are released when it ends (`retrieve.models_held`): kept resident, they held ~6 GiB of GPU memory in an idle server. A reload costs ~5 s per search.
- `src/` — the React web UI (see **Web UI**). `npm run build` writes `legal_helper/webui_dist/`, which `serve` serves; without a build the server answers with a 503 page saying to run it. To try UI work without touching the live site: a test backend (`LEGAL_HELPER_LEARNING=0 python -m legal_helper serve --port 8011`) and `LEGAL_HELPER_API=http://127.0.0.1:8011 npx vite --port 5175`.

## Web UI (redesign of 2026-11-27)

Design target and its research: `docs/ui-proposal/2026-11-agent-redesign.html`.
Behaviour follows the agentic tools (Claude Code, Antigravity, Codex);
Google supplies the surface (GM3 colour, Google Sans Flex, M3 Expressive
shape and springs).

- **One interface language** (`src/i18n/`): the Settings choice, else
  `navigator.languages` (zh* → 中文, else English). Every UI string lives in
  `en.ts` / `zh.ts` (same shape, type-checked); never write a `中文 / English`
  pair or a bare string in a component. Changing the language reloads the
  page, so module-level tables (`toolLabels.ts`) read `t` / `locale` once.
  Answers, statutes, citations and file names are content and follow the
  request, not the UI. The UI sends `Accept-Language`. The 修勾 persona was
  retired with this change.
- **Tokens** (`src/styles/tokens.css`): Google's production GM3 values (blue
  primary #0b57d0 / #a8c7fa, surface-container tiers), shadcn variable names
  kept so AI Elements and `ui/` read them. `--agent-gradient` marks the agent
  working (the § mark, the live strip) and nothing else. Springs are
  `--spring` (0.8 / 380) and `--spring-fast` (0.6 / 800) as CSS `linear()`;
  `.press` is the pill-to-rounded press morph.
- **Icons**: Material Symbols Rounded via `<Icon name>` (`components/ui/icon.tsx`).
  `index.html` loads the font with `icon_names=` (alphabetical): **a new icon
  must be added to that list** or it renders as its name. lucide remains inside
  the older chain cards.
- **The chain keeps its structure** (`ActivityChain.tsx`): thought → its tool
  rows, sub-agents as their own nodes, folding into a receipt ("已工作 1 分 52 秒 ·
  18 次工具调用 · 3 处引证已核验"); while running the header reads "工作中 · 0:42"
  and the foot names the step in progress. Sub-agents (workflow specialists,
  decks, Claude Code's Agent) are lanes (`WorkflowCard.Lane`). The citation
  audit is the chain's last step, one chip per cited source (`AuditStep`); a
  verdict that needs the reader (review / DO NOT FILE) stays visible below the
  answer (`AuditBanner`). A stage/percent progress bar was built and removed:
  stages inferred from events misread real turns. Do not reintroduce one.
- **Sidebar**: "需要你处理" = the daily run's follow-ups that name a chat;
  "最近" with a spinner for a running chat and a dot for one that finished
  off-screen; the plan's usage (the applying limit nearest its cap) at the
  foot — not the context window. The mark is `components/ui/agent-mark.tsx`
  (an M3 cookie with scales; `public/favicon.svg` is the same drawing).
- **Mid-run messages** (`legal_helper/steering.py`, `POST/DELETE
  /api/chats/{id}/steer`). A message sent while a turn runs is queued above the
  composer and reaches the author at its next tool boundary: a `PostToolUse`
  hook's `additionalContext` on `claude_code` (main thread only, `agent_id`
  skips sub-agents); appended after the round's tool results on OpenAI /
  Anthropic (author only: `orchestrator`, no task id — never a specialist or
  the audit). It logs `steer_delivered` (a chain step, `data-steer`); one that
  met no boundary is sent by the UI as the next message. ✕ takes it back
  (`retract`). Keyed by run id, so a late cleanup cannot close the next turn.
- **Preview pane** (`layout/PreviewPane.tsx`, `lib/pagePreview.tsx`,
  `legal_helper/previews.py`): one pane for every deliverable plus the
  turn's Sources and Activity (the old inspector). Web pages as before
  (sandboxed `/view`); other files through `GET
  /api/chats/{id}/artifacts/{aid}/preview` (kind, reading text from
  `intake.read_any`, page count) and `…/preview/{n}.png` (LibreOffice → PDF →
  PDFium, under the process-wide `pdfium` lock, cached in `state/previews/`
  by size + mtime). Opens itself on a wide screen when a turn writes its first
  file. Selecting text in the reading view quotes it into the composer
  ("Comment" / "Source for this?").

## Authoring rules

- **SKILL.md ≤ 100 lines.** Use pointer paragraphs (`Read references/foo.md for ...`) instead of inlining deep content.
- **Frontmatter required**: `name`, `description`, `argument-hint` (optional), `allowed_connectors` (optional), `rag_collections` (optional).
- **No aviation strings outside `domains/aviation/`.** If you find yourself writing FAA/EASA/ICAO/IDERA/Cape Town/MRO/AD/SB inside `skills/` or `playbook/`, stop and put it in `domains/aviation/overlays/<skill>.md` instead.
- **PRC primary, comparative second.** Generic skills follow general playbook §0: legislation by 立法法 rank (宪法 → 法律 → 行政法规 → 地方性法规 / 规章), then 司法解释 (legal effect, cited after the statute it applies), then cases by weight label (指导性案例 应当参照 → 案例库参考案例 参考 → other 类案 persuasive); 规范性文件 and SPC 会议纪要 support reasoning only, never as 裁判依据. US/EU when relevant.

## Document, deck and diagram production

**Every deliverable can be written, measured, looked at, and repaired before
it is reported as done** — the measuring is automatic on every render; looking
and repairing are the model's call (**Looking is opt-in**). This is the Excel
loop below, generalised: inspect → guarded edit → diff → re-inspect became
write → lint → render → repair → re-lint. The deterministic layer comes first
because it costs nothing.

- **Every deck is made by ppt-master, through `create_deck`** (`tools/decks.py`).
  A presentation, a single slide, a diagram slide, 汇报材料, 课件 — on every
  authoring surface: the author and a general specialist
  (`workflow._document_io_tools`) and every in-tree skill specialist
  (`tools.skill_tools_for_task`). It runs ppt-master to completion in a forked
  `SkillAgent` on the `deck` role (by default the chat's own model and
  effort), never round-capped. `run_procedure` never offers ppt-master: a
  second route to the same skill would skip everything below.
- **The sub-agent sees the task, not the chat.** `create_deck` writes the
  `brief` into the workspace as the deck's closed corpus and states the
  language (default: the brief's), audience, purpose, page count, sources,
  template, the user's quick intent, and that `project_manager.py init` takes
  `--dir <workspace>` — its default is a `projects/` folder inside the skill's
  own installation. The tool description tells the caller the same thing:
  nothing absent from the brief reaches a slide.
- **The project never reaches the user's file list.** It lives under
  `<outputs_dir>/_decks/`, which the artifact scan skips (any path component
  starting with `_` or `.`); only the export is copied, to
  `<outputs_dir>/<safe title>.pptx`, never over an existing file, with lineage
  recorded from the user's inputs. The sub-agent's own `outputs_dir` is that
  workspace, so its writes, script runs and renders stay inside it.
- **A deck is verified by the tool, not by the sub-agent's word.** The export
  is found on disk (an `exports/` file wins; a copied source deck never
  counts), opened with python-pptx and counted, linted, and matched to
  ppt-master's own postflight report. The result is compact JSON:
  `status` (`ok` | `failed` | `unavailable`), `pptx_path`, `slides`,
  `gate_verdict`, `decisions_under_delegation`, `lint_summary`, `next_step`,
  plus `project_dir`, timing and tool-call counts. Without ppt-master the
  status is `unavailable` with the install instruction; there is no fallback
  writer, and `next_step` says not to substitute another format.
- **Progress reaches the stream while it runs.** `DeckProgress` sits over the
  active event sink for the run and turns each sub-agent tool call into one
  `deck_progress` event (`stage`: page_authored, quality_gate, export, …;
  `message`, `ok`/`exit_code`, `current`/`total` pages), forwarding the
  sub-agent's own tool events unchanged; `logging_setup.sub_agent_scope` tags
  them with the `create_deck` call, so the UI nests them under it (see
  **Specialist events name their parent call**); the deck card
  (`components/parts/ProcedureCard.tsx`) reads "running" until `create_deck`
  itself returns, with pages against the target and the latest step.
- **The deck sub-agent runs at low effort and patches instead of rewriting.**
  The `deck` role is `effort: low`, and the sub-agent holds `edit_text_file`
  (exact-string replace) beside `write_text_file`. Measured 2026-10-15 on
  gpt-6-luna, the same 3-page brief, deck stage only: 774 s → 292 s, 61 → 43
  requests, 79.9K → 19.9K output tokens. At the chat's effort (medium) three
  quarters of the output was reasoning, the spec lock was written four times
  and every page three times in full; now the lock is written once and every
  repair is a patch. The low-effort deck lost about a point of design polish
  (the timeline and per-point pinpoints of the earlier run) and gained a case
  caption and page numbers; the user chose the faster deck.
- **Decks the user already has** are read and changed with `inspect_pptx`,
  `edit_pptx_text`, `reshape_pptx` and `render_pptx_slides`. `inspect_pptx`
  and `reshape_pptx`'s `shape_name` reach shapes inside groups, where a
  ppt-master deck keeps all of its text; `edit_pptx_text` already walked every
  paragraph. A redesign of the user's deck is `create_deck` with
  `template_path`.
- **`documents/quality.py` is a conformance floor, and only that.** Shapes off
  the canvas, pairwise overlap past 2% of the smaller shape, text that cannot
  fit its box (CJK-aware, reading the frame's real insets rather than assuming
  PowerPoint's defaults), table rows that grow past the slide
  (`table_overflow`), runs under the 11pt body / 9pt label floor, WCAG
  contrast, empty placeholders big in both dimensions. Groups are opened and
  every child mapped through its group's `chOff`/`chExt` into slide inches —
  the top-level walk saw none of a ppt-master deck's 112 nested text frames.
  Overlap between two unfilled text boxes is judged on their glyphs, not their
  line boxes. Findings carry `slide` and `shape` indices (a dotted path such
  as `"4.2"` inside a group), and `where` adds the shape's name, so a finding
  names a location the model can go and look at.
  For Word, PDF and Excel the floor is: an ordered list that keeps counting
  across a heading (plain "1." lists only — "第%1条" clause numbering runs on
  by design), literal Markdown residue (`**`, `[x](http`, `####`, `|---|`,
  `[^1]`, `~~`, `<br>`) by paragraph / table cell / page, a table that runs
  onto another page without a repeating header row (needs the render's PDF),
  and XLSX error values and formulas with no cached value. **A file type with
  no checks reports `conformance: "no checks for this type"`, never "pass"**,
  and an unreadable file reports "not checked".
- **A check belongs here only when a pass means "nothing is provably broken".**
  It loses its place the moment a pass could be read as "this is good".
  Coverage, overfill and dead-band were all deleted on that test: measured over
  89 slides of real reference work plus 9 generated ones, `canvas_underfilled`
  ranked the emptiest generated slide (three cards holding ~45 characters, 0.81)
  *above* the reference set's densest statutory slide (ten articles with a
  holding each, 0.66) — because a pale card is ink. Every page
  `canvas_overfilled` ever flagged was correct work. All three could be passed
  by padding, and padding produced the deck that got rejected. **Do not add a
  density metric either**: the best process map in the reference set measures
  13 em, because its labels live inside grouped graphics. A CJK language-tag
  check was measured and not added: all 215 Han runs in both real ppt-master
  exports are `zh-CN` in the theme's East Asian face. Both exports lint clean
  (303 shapes); a new check must keep it that way or name a real defect.
- **Word and PDF output is PRC-ready by default** (`writers/docx.py`,
  `writers/pdf.py`). A document is Chinese when most of its words are
  (`_text.han_share` ≥ 0.5 — one fullwidth comma no longer flips an English
  memo), and then it is A4 with "第 X 页 共 Y 页"; English is Letter with
  "Page X of Y"; `page_size` overrides. Both writers parse Markdown with one
  markdown-it-py front end (CJK-friendly emphasis, so `**结论：**正文` is bold; a
  single newline is a new paragraph; raw HTML other than `<br>`/`<sup>`/… is
  printed as text). Every ordered list gets its own `w:num` with a
  `w:startOverride`, nesting is `w:ilvl`, links are `w:hyperlink`, `[^1]` are
  real footnotes, table header rows repeat and rows never split.
  `layout="gbt9704"` is verified against GB/T 9704-2012 and the
  gongwen-gbt9704-skill verifier (A4, 37/26/35/28 mm, 22 × 28 grid, 一、（一）
  1.（1） in 黑体/楷体/仿宋/仿宋 unbolded, 小标宋 title, "— n —" outside).
  `reference_docx` writes into a firm or court template.
- **The not-legal-advice notice is never part of the instrument.** It goes into
  document properties (Word `description`, PDF `Subject`) in the document's
  language; `disclaimer="none"` plus a `disclaimer_reason` omits it for
  filings and signed letters. The export path titles an answer by its own first
  heading (then the chat title, then 法律分析 / Legal Analysis by language).
- **Fonts: name the GB fonts, review with stand-ins.** A Chinese DOCX names
  仿宋 / 黑体 / 楷体 / 宋体 / 方正小标宋简体 — what the reader's Word/WPS has. A review
  render (`render_docx_pages` / `render_xlsx_pages`) passes
  `documents/review_fonts.conf` to soffice as `FONTCONFIG_FILE`, so each role
  gets a distinct open face, and tells the model which faces are stand-ins.
  Never edit the user's fontconfig; never bundle a GB font (方正 faces are
  commercial, and the tree is MIT).
- **Style is not in the code.** Whether a title should assert or name, whether
  load should vary, whether a deck needs an ask — those differ between an
  internal 汇报, a training 宣贯, a seminar talk and a pitch, and none of it is
  derivable from a corpus. Guide the model and let the model decide; an
  earlier attempt encoded one genre's conventions as a schema of roles,
  exhibit floors and profile flags, and it was deleted. When the user supplies
  a reference deck or template, that governs — and when they supply a mature
  external skill, drive it rather than reimplementing its judgement (see
  **External procedural skills**).
- **Rendering an authored file measures it and shows it, in one call.**
  `tools/documents._visual_result` builds a contact sheet, runs
  `quality.lint_artifact` over the pages, and returns both as an image result,
  so the pages arrive as image blocks the model actually sees with the
  findings and a `next_step` beside them. The findings stand in for advisory
  prose ("check each page for overflowing text…"): every such clause is
  arithmetic, and nothing could tell whether an instruction had been followed.
  `authored=False` for a file the model is *reading* (`render_pdf_pages` on a
  PDF that `write_pdf` did not produce) — telling it to repair a source PDF
  it never wrote drove repeat single-page renders. `render_pptx_slides` runs
  LibreOffice under a per-call profile (`documents/soffice.convert`): on the
  shared default profile two concurrent renders failed one of them.
- **Looking is opt-in; measuring is not.** Nothing forces a `render_*` call,
  but once one happens the lint is attached whether the model asked for it or
  not. There is no enforced write→review→repair loop (see **Visual review**).
- **A diagram on a slide is ppt-master's; a diagram as a picture is
  Graphviz's.** `render_flowchart_image` is for a Word document, an email or
  the chat. Mermaid `flowchart` / `graph` sources become DOT (subgraphs become
  clusters, decisions diamonds, labels wrapped into balanced lines) and
  `mindmap` sources a left-to-right tree with plain ties; Graphviz measures
  every label in the font it draws, so boxes fit their text. A source the
  parser cannot read, and every other Mermaid type, goes to mermaid-cli; a
  structure of nested containers is D2.
- **The Mermaid parser keeps what the author wrote.** `A -- yes --> B` as well
  as `A -->|yes| B` (only the piped form used to match, so every labelled
  decision branch was dropped in silence), chains `A --> B --> C` (a plain
  `finditer` consumed `B` and lost `B → C`), open links `---` and thick `==>`,
  quoted labels and `<br>` breaks.

### Web pages are published, not downloaded

- **An .html deliverable is served at `/view/<chat_id>/<path>`** (`legal_helper/pages.py`,
  route `server.view_chat_page`) — on the chat's own domain, behind the same
  tunnel and Access app, nothing to configure in Cloudflare — and previews
  in a pane beside the chat (`components/layout/PagePreviewPanel.tsx`,
  `parts/PageCard.tsx`, state in `lib/pagePreview.tsx`). Motivating case
  (2026-11-19): a risk dashboard delivered as a download did nothing on a
  company PC that blocks scripts in local files; four turns went to browser
  modes and a script-free copy. Served from the chat's own domain it runs
  wherever the chat UI runs.
- **Sandboxed both ways**: CSP `sandbox` without `allow-same-origin` on the
  response (so a tab of its own is sandboxed too) and the same flags on the
  iframe. A model-written page — possibly from injected document text —
  cannot read `/api` under the viewer's Access cookie. The cost is Claude's
  own artifacts': no localStorage / sessionStorage / IndexedDB / cookies, and
  pages are single self-contained files (a sub-resource request from an
  opaque origin may not carry the Access cookie). `_`/`.` folders and paths
  outside the chat folder 404. `Cache-Control: no-store, no-transform`: a
  rewrite shows on refresh, and Cloudflare's Rocket Loader (on for the zone)
  does not rewrite the page's inline scripts.
- **The rule says the scripts run.** "Runs sandboxed" alone did not: on the
  first turn after deploy, the risk chat's Claude Code session still carried
  "scripts are blocked on their machine" from its history and planned a
  CSS-only dashboard.
- **Live while the turn runs**: `PageWatch` stats the chat folder's pages
  (hidden folders pruned, not walked) after every `local_tool_call_finished`
  and emits a transient `page_preview`; the pane opens the first time on a
  wide screen and reloads on each rewrite while it shows that page. The
  end-of-turn `artifact` carries `view_url` and takes over the card.
- **Writing one**: Claude Code uses Write; the API author loop has
  `write_page` (group `pages`, deferred; in `REPLACED_TOOLS` for Claude Code).
  The rule is in `answer_contract.deliverable_rules`. The answer lint links a
  page — absolute path or a relative name the turn's folder holds — to its
  `/view` address. Verified 2026-11-19 on Claude Code (Opus 5.5) and
  gpt-6-luna: pane opened mid-turn at ~20 s.

### Document intake and editing

- **One reader for every format** (`documents/intake.py`, used by
  `read_document` and attachments). Word (.docx, and .doc/.rtf/.odt/.wps via a
  cached LibreOffice → .docx conversion) goes through `documents/docx_reader.py`:
  tracked changes as `{++…++}` / `{--…--}` under a one-line summary (they read
  as accepted text before — a counterparty's markup looked agreed), headers and
  footers as `[Header]` / `[Footer]`, and numbering labels computed from
  `numbering.xml` as Word shows them (第一条, not anydoc's `- 第1条`). PDFs get
  `[page N]` markers, `pages=`, and RapidOCR for image-only pages (cached by
  sha256 + page under `state/ocr_cache`, labelled `· OCR`); a read under 200
  characters always carries a warning. OFD is read in-tree; a .zip lists its
  members (`path="a.zip::member"`). An unknown binary is an error naming what
  is supported — never `read_text(errors="replace")` garbage.
- **One clause index** (`documents/clauses.py`) serves the attachment outline,
  `read_document(section="第三条")`, `extract_clauses` and `redline_docx`
  anchors; 第三条 = 第3条 = "3" resolve to the same clause.
- **DOCX edits never blank a run.** `edit_docx_text` / `reshape_docx` edit the
  text elements (`w:t`, `w:tab`, `w:br`), so footnote/comment references,
  fields and drawings in the same run survive; paragraphs carrying tracked
  revisions are refused with a pointer to `redline_docx`. `inspect_docx` lists
  every body paragraph under the 0-based index `reshape_docx` ops take.
- **Every DOCX edit returns `integrity`** (`documents/integrity.py`):
  ooxml-integrity (MIT) `compare` + new `check` findings, plus in-tree counts
  of bookmarks, fields, section breaks and endnote references. Losses only.
- **Tracked changes out:** `redline_docx` (anchored by text, clause label or
  paragraph index; tabs survive run splits; `w:trackRevisions` set; enforced
  protection other than tracked-changes refused; every miss returns a
  `reason` + `hint`) and `compare_docx` (LibreOffice compare over UNO in the
  system Python, `_lo_uno.py`). Both are gated by the round-trip contract:
  accept-all = revised text, reject-all = original.
- **No edit overwrites its source.** An output name equal to the input goes to
  `<stem>_vN` and the result says so (7 of 121 edit calls had overwritten
  theirs); every derived file is recorded in `documents/lineage.py`.
- **`reshape_xlsx` row/column inserts and deletes behave as in Excel**
  (`documents/xlsx_shift.py`): merges, validations, conditional formats,
  formula references on every sheet, defined names and row heights move with
  the cells, and each op reports its `side_effects` (#REF! included).
  `set_styles` starts from a copy of the cell's font, so theme colours work.

### Excel / workbook operations

Excel work is a general document-tool capability, not a legal method. The
author does it with the spreadsheet tools, which tool search finds in the
`spreadsheet` group; it needs no method and no specialist.

For existing `.xlsx` files:

1. Use `inspect_xlsx` to identify sheets/dimensions.
2. Use `inspect_xlsx_range` for the actual range to be edited. Do not use
   markdown-export row numbers as edit coordinates; blank rows and merged
   headers can shift them.
3. Use `edit_xlsx_cells_checked` for guarded scalar edits with
   `check_expected=true` where possible and `protected_ranges` for columns
   that must not change.
4. Use `diff_xlsx` after editing to prove intended cells changed and protected
   ranges have `diff_count=0`.
5. Re-inspect the output before reporting success.

Use `write_xlsx` for new workbooks. Preserve formulas, styles, merged cells,
sheet names, file/manual names, and protected columns unless the user
explicitly asks for restructuring.

`write_xlsx` computes every formula and stores the result as the cell's cached
value (`writers/_xlsx_recalc.py`): LibreOffice recalculates a *copy*, the
values are written into the openpyxl file's `<v>` elements, and LibreOffice's
re-export is discarded, so styles, charts and validations stay byte-identical.
The `formulas` engine is the fallback without soffice and the second opinion
for a LibreOffice 7.3 `#NAME?` (XLOOKUP, LET). ISO date strings become date
cells, `number_formats` sets formats per column/range, and widths count a Han
character double. An openpyxl round-trip (the edit tools) drops cached values;
the lint reports them as `formula_without_cached_value`.

## Cost center / usage ledger

- Every provider turn (both providers, run/tool_runner **and** stream paths)
  appends normalized token usage to `state/usage/usage-YYYY-MM.jsonl` via
  `legal_helper/usage.py` (`record_usage`). Month-keyed files make the
  summary reset each calendar month while keeping history.
- Billing semantics differ per provider and `usage.py` prices accordingly:
  Anthropic cache read/write are separate buckets; OpenAI cached tokens are a
  discounted subset of `input_tokens`.
- **OpenAI long-context surcharge**: a request whose `input_tokens` exceeds
  `OPENAI_LONG_CONTEXT_THRESHOLD` (272K) bills at 2x input and 1.5x output for
  the whole request. This is modelled (`is_long_context`), and
  `month_summary` reports `long_context_requests` per model and in totals.
  **The surcharge is per request, the ledger row is per turn.** The OpenAI
  provider counts a turn's requests and keeps the share that came from
  requests over 272K (`requests`, `long_context` on the row), and only that
  share is surcharged. Rows written before 2026-10-12 carry only the turn's
  sum, so they are surcharged whole when the sum crosses 272K — an upper
  bound: 2026-08 is $133–191, 2026-09 $79–119. The earlier "under-reported
  by 21% / 31%" figures came from that turn-sum rule.
- OpenAI cache writes (`input_tokens_details.cache_write_tokens`, reported as
  `cache_write_input_tokens`) are a subset of `input_tokens` billed at the
  model's `cache_write` rate (1.25× input); each input token is priced once —
  ordinary, cached or written. Ledger rows before 2026-10-12 recorded 0 writes.
- `GET /api/usage` serves the month summary (`?month=YYYY-MM` for history);
  the web UI's settings dialog renders it (`CostCenter` in
  `src/components/controls/SettingsDialog.tsx`).
- Pricing table: `DEFAULT_PRICING` in `usage.py`, **verified 2026-09-22**
  against the official Anthropic and OpenAI pricing pages; override with the
  `LEGAL_HELPER_PRICING_JSON` env var (same shape) when list prices change.
  Re-verify at each monthly review — the whole gpt-5.6 family moved between
  July and September and the stale table was wrong in both directions.
- `scripts/monthly_harness_review.md` + `.sh` — recurring monthly harness
  review (external sweep + repo audit + cost-center check), designed for a
  crontab entry `23 9 1 * *` running the shell script.

## Context & memory management

- **Every input-side limit is carved out of one number: `context.turn_input_ceiling_for`.**
  It is the smaller of a tier share of the *input* window
  (`effective_context_window_for` = window − `max_tokens`, because the window is
  shared with the output) and the provider's pricing cliff
  (`cost_ceiling_for` = 272K − 13K buffer for OpenAI, None for Anthropic). The
  ceiling is then divided: the fixed overhead (system prompt + loaded tool
  schemas — ~21K when measured on 2026-09-21 with every tool loaded; the
  schema share has since dropped to ~3K behind tool search, below), 30% to the
  transcript digest (`DIGEST_SHARE_OF_TURN_CEILING`), the rest for tool
  results and the user's message — tool results get no fixed
  share, because in-turn clearing (below) keeps them under the ceiling. **If you
  change the digest share, re-check that the sum still fits** — the arithmetic
  is the whole point. A fraction of the window alone put the trigger
  at 750K on a 1M model while OpenAI started surcharging at 272K, and that gap
  was ~55% of the 2026-09 bill.
- **Compaction is tier-aware, not a constant.** `context.compaction_threshold_for`
  returns 0.75 for frontier models and 0.55 for the fast tier
  (`is_fast_tier`: haiku / luna / mini / nano). Rationale: strong agents do
  better carrying the transcript further and isolating work in sub-agents,
  weak ones do better summarizing early. `chat_compaction_threshold: 0.0` in
  `config.yaml` means "derive"; any positive value pins it for every model —
  but it tunes the window share only, never the pricing cliff.
- **The compaction decision uses the provider's token count, not the estimate.**
  `context.compaction_decision` takes `provider_usage_tokens` (the input of the
  turn's *last request*, `last_request_input_tokens` on the provider's `done`
  usage, read via `context.context_tokens_from_usage`; the UI's context ring
  shows the same number) and treats it as authoritative: it counts the system
  prompt, tool schemas, attachments and tool results, none of which a
  transcript estimate can see. Never feed it the turn-summed `input_tokens` —
  that is billing, and summed over a 30-round loop it read 3.64M on a
  1.05M-window model. The CJK-aware estimate stays as the fallback and is
  reported alongside.
- **Tool results are budgeted per tool** (`legal_helper/tool_budget.py`), in
  estimated *tokens* rather than bytes — the same 50 KB is ~12K tokens of
  English and ~50K of Chinese. Over-budget results either truncate with a
  stated loss or spill to `state/tool_results/` and hand the model a path to
  `read_document(path=…, offset=…, limit=…)`. Add a heavy new source to
  `_EXACT_BUDGETS` / `_PREFIX_BUDGETS`. Two exemptions are load-bearing:
  a result carrying inline images is never re-serialised (it would break the
  image protocol), and a result that *is* the deliverable — `run_workflow`'s
  bundles, `cite_check_report_tool`, the grounding tools (`EXEMPT_TOOLS`) — is
  never cut, because truncating it shortens the answer rather than the
  evidence. Both providers apply this at their tool-execution sites; keep them
  in step.
  **The image exemption is a hole, not an entry in `EXEMPT_TOOLS`.** Both
  providers skip `apply_result_budget` entirely for any image-carrying result
  (`openai_provider.py` and its Anthropic twin, at each tool-execution site),
  so text riding along with a render — the lint payload, for instance — is
  un-budgeted. Keep such payloads small, structured and self-capping;
  `quality.QualityReport.to_payload` enforces its own character ceiling and
  groups repeated checks rather than listing them per slide.
- **Task completion outranks budget: nothing caps a turn's work.** Every
  `*_max_iterations` defaults to 0 (= no round limit; a positive value is still
  honoured), and there is no cumulative tool-output budget. Both used to stop
  work mid-task — an 8-round cap on the main loop cut a workbook reshape at
  ~33 calls with no answer written. **Do not reintroduce a cap on rounds or on
  cumulative tool output**; solve growth with context management instead.
- **Long loops are kept under the ceiling by clearing, not stopping**
  (`legal_helper/turn_compaction.py`, both providers). On **OpenAI**, before
  each request the projected input (provider's count for the last request +
  results appended since) is checked against `turn_input_ceiling_for`; past
  it, the oldest tool results are saved to `state/tool_results/` and replaced
  by a stub naming the path for `read_document`, down to `CLEAR_TARGET_SHARE`
  (50%) of the ceiling so the cache-busting pass is rare. Lossless by
  construction: a result that cannot be saved is not cleared. The latest round
  is never touched; `EXEMPT_TOOLS` deliverables go last. OpenAI keeps a local
  mirror of the conversation and, on a clearing pass only, re-sends it (output
  items as `item_reference`) instead of chaining `previous_response_id`, then
  resumes chaining.
  **On Anthropic the transcript is never edited client-side.** Opus 5.5 binds
  each thinking block to the exact history before it: editing an earlier
  `tool_result` invalidates every later thinking block (silently dropped on
  older accounts — this one, measured 2026-10-07 — and a 400 on accounts
  created on or after 2026-08-31). The server clears instead
  (`clear_tool_uses_20250919`, `turn_compaction.anthropic_context_management`):
  trigger = the turn ceiling, `clear_at_least` = (1 − `CLEAR_TARGET_SHARE`) ×
  ceiling — measured, the server clears in sticky chunks of (input − trigger)
  + `clear_at_least`, and later requests read the cleared prefix from cache —
  `keep` = 10 newest tool uses, `EXEMPT_TOOLS` excluded. Losslessness is kept
  append-only: once a turn's projected input reaches half the trigger,
  `ClearingNotes` saves each sizeable result and names it in a text block
  after the round's `tool_result` blocks, which clearing does not touch. If
  the clearable results total less than `clear_at_least`, nothing is cleared.
- **Model windows live in `context._WINDOWS`.** A model missing from that dict
  silently gets `_DEFAULT_WINDOW` (200K) — which is how a 1M-window model ends
  up compacting at ~120K. **Add every new model ID here, to
  `usage.DEFAULT_PRICING`, and to the `*_HIGH_EFFORT_MODELS` tuple in
  `config.py` at the same time** — for OpenAI, its rows in the
  `openai_provider` capability tables too (**Provider parity contract**), and
  no model is offered before it passes the tool-search probe.
- **The SSE stream closes at `done`; summary and title run afterwards** on a
  per-chat serial worker (`server._submit_chat_housekeeping`: one job at a
  time per chat, in order, each reading the summary the previous one wrote)
  at the `title` (none), `summariser` (low) and `memory_rebuild` rows of
  `role_profiles`. They used to hold the stream — and the disabled composer — open for p50 8 s,
  p90 63 s. Their `memory_updated` / `chat_updated` events normally reach no
  one; what they persist is what a reload, or a re-read of the chat list,
  shows. **A `claude_code` turn writes no summary** (below).
- **A chat's summary is made where it is read, and rebuilt from the
  transcript — never from itself.** Re-summarizing a summary erodes detail
  every pass (context collapse); do not reintroduce a "rewrite this summary"
  prompt. Between rebuilds it rolls forward by delta (`+ Section | …` /
  `- Section | …`, merged by `memory.apply_delta`; an unparseable delta leaves
  it intact). Deltas alone only grow: on 2026-11-15 an 86-message chat's
  Goals were fourteen "用户要求…" lines in the order asked, superseded ones
  among them, 77 characters under the cap past which the tail — Open, then
  Artifacts — was cut. So:
  - **OpenAI / Anthropic chats** read the summary every turn: delta after each
    turn, and every `memory.REBUILD_EVERY_MESSAGES` (12) messages
    `memory.rebuild_summary` writes it anew from the whole transcript
    (`server._roll_chat_memory`, role `memory_rebuild`: main tier, medium).
  - **`claude_code` chats** carry the chat in their session and read the
    summary only when a fresh session opens on a chat that has answers
    (provider switch, `claude_code_resume_failed`): 5 times in 146 turns
    from 11-01 to 11-15, while a per-turn delta ran after every one. The
    executor calls `fresh_memory` then, and `server._fresh_chat_memory`
    rebuilds the summary if anything was said since the last rebuild. The
    same call runs before an OpenAI / Anthropic turn that takes over from a
    `claude_code` answer.
  - Each rebuild is a `memory_rebuilt` event with the summary it replaced.
  - Past `_MAX_SUMMARY_CHARS` the summary sheds whole bullets, oldest first,
    from the largest of Goals / Facts / Conclusions before Artifacts and Open
    (`memory.fit_summary`); it is never cut mid-text. An indented line or a
    line of prose belongs to the bullet above it (`parse_summary` dropped
    them, and "写作要求：" survived without the requirements under it).
  - `ProjectStore.compact` (cross-chat) is still delta-only; no project has
    memory yet.
- **Attachments: inline what fits, outline the rest — decided in tokens.**
  Text attachments are inlined in order while their *extracted* tokens
  (`context.estimate_tokens`, CJK-aware) fit `_INLINE_SHARE_OF_TURN_CEILING`
  (0.4) of `context.turn_input_ceiling_for`; the rest — a single huge one
  included — degrade to an outline (clause labels from `documents/clauses.py`,
  headings) plus the `read_document(…, section=…)` call that opens them. Bytes
  were the wrong unit: one 353 KB workbook extracted to ~367K tokens and was
  inlined into every sub-agent. `LEGAL_HELPER_INLINE_ATTACHMENT_TOKENS` sets the
  budget in tokens (`0` = never outline). Images and provider-side PDFs are
  unaffected; HEIC/BMP/TIFF are converted to JPEG first. An inlined attachment
  says it is the file's
  complete extracted text (and names embedded images, and for a workbook
  that cell addresses need `inspect_xlsx`): without that the model re-read
  every inlined Office file with `read_document` — two of five rounds of a
  27-file turn; replayed, 0 re-reads in 6 of 6 runs.
- **Anthropic server-side clearing is on by default.**
  `LEGAL_HELPER_ANTHROPIC_CLEAR_TOOLS` set to `0`/`false`/`off` turns it off; a
  number pins the trigger in tokens. It was opt-in while the trigger sat at a
  fixed 120K and every pass busted the cache; derived from the turn ceiling it
  fires only where the turn would otherwise run on to the window, and it is
  the only form of clearing preserved thinking allows.
- **Anthropic caching: 1h on the stable prefix, an automatic breakpoint on
  the loop.** The tool list and system prompt carry `ttl: "1h"` breakpoints
  (the next turn usually starts 5–60 minutes later); inside a local-tool loop
  a top-level `cache_control` adds a 5-minute breakpoint that follows the
  conversation, so each round reads the last. It is left off one-shot calls,
  where it would only bill the write premium, and whenever the explicit
  breakpoints already fill the four slots (a fifth is a 400). Measured: four
  breakpoints plus hosted web search is accepted.

## One author loop, the workflow as a tool, and the output contract

- **There is no router.** The chat's own model (the `author` role: the user's
  model and effort) reads every turn and answers it in one tool loop —
  greetings, exam questions and memos alike. Until 2026-10-14 a fast-tier
  router (luna, effort low, no tools) chose the path per turn and, for 48% of
  turns over 2026-10-08..14, wrote the answer itself inside a JSON field; one
  of those was a wrong LSAT necessary-assumption answer, shipped under the
  chat model's name because the direct path reported no usage. The router
  also never decomposed a turn in that window. Plan and measurements:
  `docs/plans/2026-10-14-single-agent-loop.md`. Do not put a classifier or a
  cheap model in front of the author; the fast tier does side work only
  (rolling summary, title).
- **The author decides what it needs** (`workflow.WorkflowExecutor.stream`):
  which method to load, whether to research, whether to delegate, whether to
  ask one clarifying question. Its tools are one surface
  (`workflow.author_tool_surface`): hosted search, document tools, the
  research tools (`legal_sources` / `legal_search` / `legal_fetch`, PKULaw
  among their sources), `retrieve_legal`, `load_skill` / `read_skill_file`,
  `load_pack` and the loadable packs' source tools, `run_workflow`, project
  tools. It carries no raw MCP tool. A skill specialist and the citation audit
  also reach the HTTP MCP tools their `allowed_connectors` admit
  (`"pkulaw_*"`) through `tools.skill_tools_for_task`.
- **Methods load on demand** (`tools/skill_resources.load_skill`). The system
  prompt lists each in-tree method by name and one line
  (`authoring.methods_block`); `load_skill` returns the SKILL.md body without
  its bundle-contract sections, the active pack's overlay, and the file list
  `read_skill_file` opens. A method the user picked in the UI (`skill_hint`)
  is inlined in the request tail. A specialist's own `list_skill_references` /
  `read_skill_reference` resolve the skill from `agent_name_var`, so they work
  only inside a specialist.
- **The multi-agent workflow is a tool** (`multi_agent.run_workflow_tool`).
  The author calls `run_workflow(objective, tasks)` with up to
  `max_workflow_tasks` (3) specialists — title, method, self-contained task,
  optional `depends_on`; each runs as a `SkillAgent` (or the general
  specialist) on the `specialist` role, in parallel under
  `effective_max_concurrent_agents`, with one retry after a transient failure,
  lowered concurrency for the batch on a rate limit, and fail-soft gaps; the
  bundles and open gaps return as the tool result and the author integrates
  them in the same loop (integration rules in `authoring.workflow_guidance`).
  Depth is one: specialists never hold the tool. The result is exempt from the
  result budget. A resumed run reuses a bundle with the same method under the
  same task id, or under the same title (`RunStore.resumable_tasks`).
- **Whether the user asked for a workflow is the model's call — never a
  keyword match.** The tool description and the system prompt say a request
  for a workflow or several agents, in any language or phrasing, makes the
  tool mandatory, and that a business workflow (审批工作流程) or an agent in
  agency law is not such a request (ZCode's `CreateWorkflow` rule; Codex also
  leaves it to the model). A regex detector was built and rejected: legal
  vocabulary collides with it.
- **Specialist events name their parent call.** Every event a sub-agent
  emits — a `run_workflow` specialist, `create_deck`'s ppt-master,
  `run_procedure`'s procedure — carries `task_id` and `parent_call_id`
  (`logging_setup.task_id_var`, `parent_call_id_var`; the providers set
  `tool_call_id_var` while a tool runs and put `call_id` on tool events;
  `sub_agent_scope` tags a deck or procedure run) — the Agent SDK's
  `parent_tool_use_id` convention. Previews (`agent_delta`, a specialist's
  `tool_progress`) go through `emit_transient` and are never persisted.
  The UI nests them under the spawning tool's part (`src/api/sse.ts`,
  `components/parts/WorkflowCard.tsx`, `ProcedureCard.tsx`).
- **The turn renders as one chain of thought** (`components/parts/ActivityChain.tsx`).
  Each reasoning section is a step; the tool calls that followed it hang under
  it as one-line rows; a sub-agent call is a step of its own. The translator
  ends a reasoning segment at every top-level tool event, so thoughts and the
  calls they led to alternate in stream order — one reasoning part kept open
  across a whole turn used to sit between tool cards and grow there.
  Reasoning deltas stay transient; `_synthesis_pass` logs one `reasoning`
  event per segment where it ends, which closes the streamed segment live and
  recreates it on reload.
- **Only the text after the turn's last tool call is the answer.** Whatever
  the model wrote before a tool call ("我会先核对…再制作…") is commentary:
  `_synthesis_pass` ends the text segment at each tool boundary
  (`_TOOL_BOUNDARY_EVENTS`: `tool_call`, `tool_progress`,
  `hosted_tool_progress`) and yields it as a `commentary` event, which the
  server persists and the UI shows as a chain step with the calls it led to
  (`lib/foldChunks.answerText`; text parts before the last tool part).
  `hosted_tool_call` is not a boundary: OpenAI reports a response's searches
  at `response.completed`, after the text that followed them. Before this,
  sol's preambles reached the answer verbatim, one per round — the AirHelp
  answer of 2026-10-16 opened with three. If nothing follows the last call,
  the last commentary segment is the answer (`answer_from_commentary`). `GET /api/chats/{id}` returns a chat's newest 300
  events (`ChatStore.list_events`), so a turn longer than that — a deck turn
  with ~90 sub-agent calls — reloads without its first steps.
- **`done` names the model that wrote the answer**; the server stamps the
  message with it.
- **The answer language comes from the request's script**
  (`answer_contract.detect_language`, `workflow._turn_language`).
- **One author prompt** (`authoring.author_system_prompt`): role, conduct
  (work a disputed answer again before changing it; ask only for a fact that
  changes the answer), research conduct, the author contract, deliverable
  rules, the whole general playbook, the method list, the loadable-pack list,
  the "Tools on demand" groups, the workflow section and the jurisdiction /
  pinned-pack addendum. It is static per pinned-pack set, so it caches; a pack
  loaded mid-chat arrives as a tool result instead. Date, language and length
  tier go in the request tail (`answer_contract.author_tail`), and a method the
  user picked is appended to it — never in the system prompt
  (`tests/test_provider_cache_control.py`).
- **One output contract** (`answer_contract.py`). The author's sources list is
  one numbered line per source with a status word in the answer's language
  (已在线核验 / 未核验 / 用户提供 / 无法获得具体条款, or the English set) — no
  claim column, no disclaimer line (the UI and exports carry it once); a reply
  that states no law has no sources section. The author keeps the citation
  web search attaches and is never asked to wrap one in a markdown link; only a
  URL it holds as text (a fetched page, a connector result) may become
  `[Source, pinpoint](URL)`, and a link never has an empty target or a
  citation inside it. Asked to link every source, luna wrote empty `]()`
  targets and once put a search citation inside a link, where OpenAI's
  citation rendering swallowed the text between — 0 such answers in 868
  before that rule, 1 in 20 with it. Next steps are part of the answer
  whenever the facts call for action. The specialist bundle contract is
  Findings · Issues · Artefacts · Out of scope ·
  Sources with one label set and one length rule; a SKILL.md names only its
  artefacts. `tests/test_answer_contract.py` fails when a prompt grows its own
  copy of either.
- **A file is written for its readers; notes for the requester go in the
  reply** (`answer_contract.deliverable_rules`, rendered into the author
  prompt and the general specialist's prompt). The length tier and the author
  contract govern the chat answer only; before this, files written through
  `write_docx` had no contract, and the bare "give the path, do not paste the
  body" rule left the author no place for its caveats, so
  they went into the instrument — a department-facing 评审意见 carried the
  reviewer's own score-sheet corrections and ~15–20 evidence hedges at
  3.5–4.5× the length of the model opinion the user supplied. Replayed on
  gpt-6.1-sol (2026-10-12, 3 runs per arm): requester-input mentions in the
  file 4–11 → 0, hedges 14–23 → 1–10, length 3.5–4.2× → 2.6–3.2×, the
  same defects caught, the notes in the reply. It is the same separation
  as the not-legal-advice notice in document properties.
- **Length is a tier, not a cap.** `answer_contract.length_tier` returns the
  chat's pinned `answer_length` (brief / focused / full, each with an OpenAI
  `text.verbosity`) or `auto` — one sentence telling the author to fit the
  request, and the provider's default verbosity. It never touches max tokens,
  tool rounds or tool budgets, and an explicit length request in the message
  wins.
- **The answer lint is a stream filter** (`answer_lint.py`): it strips `utm_*`,
  collapses repeated search chips within a paragraph, rewrites upload and
  artifact paths to served routes (or to the bare file name; a path may hold
  spaces, since a deck or document is named after its title), localises the
  English status words and a `## Sources` heading in a Chinese answer (Sonnet
  writes both), rewrites each sources line to
  `N. [name](url) — status` (the chip or bare URL moves onto the name, "——"
  counts as a separator), counts sources sections and logs an `answer_lint`
  event. It works on whole lines, so a URL is never split, and it never grades
  style.
- **Specialists see the chat.** Each gets the digest as its cache prefix, the
  rolling summary, the workflow's objective and its own task (plus the
  bundles of the tasks it `depends_on`), and only the attachments its task
  names (all of them when no task names any), and reports a typed outcome —
  completed, empty, truncated, refused, failed, cancelled, or reused from a
  paused run. A context overflow is not retried.
- **Roles are a table** (`config.DEFAULT_ROLE_PROFILES`, overridable as
  `role_profiles:` in config.yaml): model tier and effort for `author`,
  `specialist`, `cite_check`, `summariser`, `memory_rebuild`, `title` and
  `deck`. By default the author runs on the chat's own model and effort, the
  deck on the chat's model at low effort, specialists on the main tier capped
  at medium, the summary rebuild on the main tier at medium, and the other
  three on the fast tier.
  Effort caps include `max`, and the dial applies to both providers.
- **Capability tools wait behind native tool search** (`tool_exposure.py`).
  Only the harness's operational tools are loaded on every request, as in
  Codex: `read_document`, `load_skill`, `read_skill_file`, `load_pack`,
  `run_workflow`, project memory, hosted web search (and a specialist's own
  skill and audit tools). Every functional tool — legal search and the local
  corpus, deadline arithmetic, Word / PDF / spreadsheet / slide tools,
  diagrams, procedures, per-jurisdiction connectors, pack sources — is marked
  `defer_loading` and found by the provider's own tool search, however often
  it is used: OpenAI `{"type": "tool_search"}` with the
  deferred functions grouped into described `namespace` tools; Anthropic
  `tool_search_tool_bm25_20251119` (deferred tools last, the cache breakpoint
  on the last loaded tool). The `tools` array never changes, so the cached
  prefix survives; the author prompt lists the groups ("Tools on demand").
  Measured 2026-10-14 on the real surface with a one-word prompt: OpenAI
  17,865 → 3,007 input tokens, Anthropic (count_tokens) 37,423 → 4,971.
  Probed on every offered model; there is no fallback path — a new model must
  pass the same probe before it is offered. A new tool joins a group in
  `tool_exposure._GROUP_OF` (connectors group by jurisdiction, and a pack's
  source tools by pack, automatically); `DIRECT_TOOLS` is for operational
  tools only, never for a functional one because it is popular. Keep
  descriptions to what the model needs to choose and call the tool — no
  rationale or history.
- **Packs are pinned or loaded by the author — never keyword-detected.**
  A pinned pack (settings, project, `--domain-pack`) is inlined in the author
  prompt from the start. Every other installed pack is listed by
  name only (`tools/pack_tools.pack_catalog_block` — "`aviation` — Aviation
  Law", no regulator names), and the author calls `load_pack(name)` when it
  judges the request falls in the domain: the result carries the playbook,
  research sources, the methods it overlays and its source tools; the turn's
  settings gain the pack, so later `load_skill` overlays and `run_workflow`
  specialists have it. The citation audit runs on the executor's settings, so
  it does not see a pack loaded mid-turn. The pack's source tools sit on the
  surface from the start, deferred like every other source tool and found
  through the provider's tool search; there is no fallback. Keyword pack
  detection was deleted on 2026-10-14: it classified intent by keyword, and
  each toggle rewrote the cached system prompt. Generic prompts name no
  domain's regulators or tools
  (`test_no_aviation_tokens_in_prompts_when_the_pack_is_inactive`).

## Answer verification and durable runs

- **A substantive legal answer is audited before the reader sees it.**
  `WorkflowExecutor._verified_synthesis` buffers the author's answer, runs the
  citation audit when the answer states law (`_should_run_cite_check`,
  decided from the answer itself), repairs what the audit flagged, and
  only then streams the prose; with the audit on, every answer is held until
  written. Research progress, tool calls and phases stream live throughout, so
  the UI still shows work happening; the `citation_audit_started` event
  drives an "auditing" phase. Gated by `verify_before_reveal`
  (default on) **and** `enable_cite_check` — note `config.yaml` currently ships
  `enable_cite_check: false`, which disables both the audit and the repair.
- **Repair is bounded and targeted.** `max_repair_rounds` (default 1) rounds,
  each one synthesis turn plus one re-audit. `_repair_prompt` passes the draft
  plus the critical/major findings and requires: fix only what was flagged,
  re-verify with tools, never invent a replacement citation, and write
  `pinpoint unavailable` / `无法获得具体条款` where that is the truth. An
  intermediate failing audit is not emitted as the answer's verdict; only the
  final one is.
- **Every run is recorded under `state/runs/<run_id>/`** (`legal_helper/runs.py`):
  `artifacts/NN-<phase>.md` per phase (a workflow's task list, each research
  bundle, the draft, each audit, each repair) plus `snapshot.json` and
  `events.jsonl`. A cancel, a provider outage or a client that disconnects
  mid-turn finishes the run as `paused`, not lost; passing that `run_id` as
  `resume_run_id` reuses the completed bundles instead of paying for that
  research again. `GET /api/runs` lists them. Every write is
  best-effort: durability must never be able to fail a turn.
- **An auditing skill cannot rewrite what it audits.** `tool_policy.py` declares
  which tools mutate a document and drops them for `READ_ONLY_SKILLS`
  (`cite-check`). The distinction is authoring versus inspection, not the name:
  the page-render family stays, because it writes a PNG so the model can *look*
  at a page to confirm a pinpoint, while `render_flowchart_image` is mutating —
  it authors a diagram rather than viewing a document. Classification is by
  explicit name, never by prefix, for exactly that reason.

### Visual review

- **A deliverable is measured on every render, and the model is shown it.**
  There is no separate review module: `tools/documents._visual_result` is the
  whole mechanism — contact sheet plus `quality.lint_artifact` findings plus a
  `next_step`, returned as an image result so the pages reach the model as
  pixels. `authored=False` marks a file the model is reading rather than one it
  wrote. Whether it *looks* is still the model's choice; whether the file is
  *measured* is not.
- **No loop forces a repair.** An enforced lint → wireframe → pixel repair
  loop was built and reverted; there is no setting for one, so do not cite
  one. If such a loop returns, bound it with `max_repair_rounds` so it shares
  the audit's cost dial, and forbid deleting content to make a slide fit —
  cutting the substance to satisfy a layout check trades away the wrong thing.

## External procedural skills

- **Two kinds of skill, distinguished by where the directory is.** An in-tree
  skill under `legal_helper/skills/` is legal methodology: the author loads its
  `SKILL.md` body with `load_skill` (bundle-contract sections stripped), and a
  specialist holding it gets the body inlined with the general playbook and
  the specialist bundle contract. A skill discovered under an external root is
  a *procedure*: it carries its own workflow, references, artifact contracts and gate scripts,
  and it is **driven**, not inlined. `ppt-master` is the motivating case, and
  `create_deck` is how it is driven (see **Document, deck and diagram
  production**). Any other installed procedure — a GB/T 9704 公文 generator
  with its red head, say — is driven by `tools/procedures.run_procedure` the
  same way: a sub-agent under the host contract in `<outputs>/_procedures/`,
  only the files it names under `## Deliverables` copied out. That tool is on
  the author's surface only while such a procedure is installed.
- **Discovery is `skills.skill_roots()`, and this package is always first.**
  It cannot be configured away — the in-tree legal skills are the product, and
  a mistyped `LEGAL_HELPER_SKILL_ROOTS` must not be able to delete them. That
  variable replaces the *external* roots only (default `~/.claude/skills`), and
  an earlier root shadows a later one so a third party cannot silently replace
  a methodology. **Nothing hardcodes a skill name**: two hand-kept allowlists
  once drifted apart and left `flowchart` and `docx-redline` on disk and
  unreachable. The author's method list and `run_workflow`'s method enum are
  the discovered in-tree methods (cite-check excluded; the enum adds
  `general-answer`); external procedures are never workflow tasks.
- **Discovered directories are resolved.** The install that keeps `.git` is a
  symlink into the clone's `skills/<name>/`, and every containment check
  compares resolved paths: an unresolved link made `run_skill_script` refuse
  each of the skill's own scripts.
- **Four tools make driving possible** (`tools/skill_runtime.py`), and the
  containment is the point. `write_text_file` and `edit_text_file` write only
  under `outputs_dir`, **not** `project_root`, which holds the source tree. `run_skill_script` runs
  only a `.py` (this Python) or `.mjs`/`.js`/`.cjs` (Node via
  `writers._node.find_node`) that resolves *inside* a discovered skill's
  directory — the skill directory itself is resolved first, so a staged skill
  that is a symlink into a checkout works and a script linked out of it does
  not — with `argv` as a list so there is no shell to inject into; a non-zero
  exit is returned as data, because that is how a skill's own gate reaches the
  model. mizzlelover/gongwen-gbt9704-skill (MIT, `.mjs` generator and
  verifier) is the Node case; it is staged as an intact clone, not vendored.
  `list_skill_dir` exists so reference paths are read rather than guessed.
  The trust boundary is the skill root: a script under a configured root runs
  with the harness's privileges, so never point a root at a directory the
  model can write to — the two tools compose into arbitrary code execution.
- **An external skill gets a host runtime contract, never the playbook.**
  `agent._external_skill_prompt` supplies the resolved absolute `SKILL_DIR`
  (such a skill is typically told never to guess it), the call mapping, and
  what does not hold here: `SKILL_DIR` is read-only, so a command whose default
  output lies inside the installation is pointed at the work directory;
  `run_skill_script` sets no environment variables and waits at most 900 s;
  `read_document` returns ~12K tokens per call, so a long reference is paged to
  its end; there is no interactive channel, so a blocking user gate runs under
  the skill's own explicit-delegation provision and the decision is reported
  under `## Decisions under delegation` rather than fabricated. ppt-master
  skips its confirmation only on the *user's* explicit delegation, so the deck
  request itself says the user delegates every confirmation stage: stated only
  in the host contract, luna at low effort stopped at the gate and asked for a
  reply that cannot come; and there are
  no background processes, so a preview server is never started. Handing it
  the PRC playbook would be a conflicting instruction, not extra context.
- **A procedure must never be round-capped.** It spends rounds reading its own
  workflow, authoring one artifact per page, running its gate, repairing, then
  exporting; an 8-round research cap could not reach its export step at
  all. `external_skill_max_iterations` and `sub_agent_max_iterations` both
  default to 0 (unlimited) — under-budgeting a loop does not make it cheaper,
  it makes it fail after paying for most of the work.
- **The in-tree authoring contract does not apply to external skills.** Under
  100 lines, a not-legal-advice line, a reference to the general playbook —
  those are contracts about methodology we maintain. Contract tests iterate
  `skills.internal_skill_names()`; `list_skills()` reports every discovered
  skill and flags which are external.
- **Never vendor a large external skill.** `ppt-master`'s skill folder is
  83 MB / 13k files and its `attribution_guard.py` fails closed on any
  modification, so it must remain an intact official distribution at a
  configured root.

## Practice memory (the daily learning loop)

- **One user, one memory, one run a day.** `state/learning/` holds what the
  harness has learned about how its user works: `profile.md` (standing
  preferences, ≤ 2,400 characters), `lessons/<slug>.md` (one behaviour each:
  frontmatter `kind` — writing / deck / research / sources / depth / workflow
  —, `when`, `evidence`, `updated`, optional `path` to a model document; body
  ≤ 700 characters), `interests.md`, `notes/` (the run's own), and
  `home.json` (the front page). Plain files: the user can read and edit them,
  and the settings dialog lists them and deletes a lesson.
- **The notes are style and working preferences, never law.** A remembered
  legal conclusion would bypass research and the audit; the run's prompt
  forbids one and the author is told the notes are not a source.
- **The daily run** (`learning/daily.py`) starts from a thread of `serve` at or
  after `learning_hour` (05:00 local) once no chat is answering, on the Claude
  Code login whatever provider the chats use (role `learner`: main model,
  effort medium). `export.py` writes `inbox/<date>/`: the chats that moved
  (user turns nearly whole, answers clipped), ratings left on answers, a diff
  for each upload that is an edited copy of a file the helper wrote (the
  strongest evidence there is), and how often each lesson was selected. One
  agent run (Read / Write / Edit / Glob / Grep / WebSearch / WebFetch, cwd =
  the memory; a PreToolUse hook refuses writes outside it and under `inbox/`)
  updates the notes and rewrites `home.json` — cards, attention items and
  news change in the same pass. Afterwards `home.json` is validated
  (`store.clean_home`; an unusable one is replaced by the previous day's),
  unparseable lessons are named in `state.json`, and the notes as they were
  are kept under `history/<date>/` (30 days). A failed run is retried after an
  hour, three times a day at most. `python -m legal_helper.learning.daily`
  runs it by hand; so does 立即更新 in settings.
- **A state directory with no chats never runs it**, and
  `LEGAL_HELPER_LEARNING=0` turns the loop and the notes off for one process:
  set it on a test server that shares a real state directory, or it spends
  plan quota on a run of its own.
- **Notes reach the author in the request tail, never the system prompt**
  (`select.memory_block`, both author paths): the profile always, lessons by
  relevance. Selection is the usual one for in-context examples — score each
  lesson against the request, drop what is under a floor, pick by maximal
  marginal relevance under a token budget (`learning_lesson_tokens`, 1,200;
  at most 8), most relevant last. When every lesson fits, nothing is ranked.
- **The ranker is bge-m3 on the CPU, kept for the server's life** (~2.3 GB
  RAM, a query in ~0.1 s; the corpus search's per-search GPU load costs ~4 s,
  which a request cannot wait for). Cosines are read as a margin over the
  median lesson for the same request (≥ 0.09), because raw bge-m3 scores sit
  in a narrow band — "谢谢" scores 0.50 against its best lesson, a real match
  0.55–0.68 — and a literal term match admits a lesson at half that margin.
  Calibrated 2026-11-11 on eleven requests against the first 36 lessons:
  small talk and off-topic requests select nothing. While the embedder loads,
  or if it cannot, the keyword ranker serves; it put no deck lesson on a deck
  request, which is why it is not the default.
- **Deck lessons go to whoever builds the deck** (`select.deck_block`): into
  `create_deck`'s task and the `deck-builder` sub-agent's prompt, since
  neither sees the chat.
- **Front page**: `GET /api/home` serves `home.json`; `WelcomeScreen` shows
  attention items, the cards (the built-in `TASK_CHIPS` until a run has
  happened) and the news, labelled as unverified. It renders outside
  `<Conversation>`, which pins to the bottom. 👍 / 👎 under an answer
  (`POST …/messages/{id}/feedback`, `feedback.jsonl`) feed the next run; 👎
  asks for a sentence, because the note is what the run learns from.
- The first update (2026-11-11) was done by hand over all 302 chats: 36
  lessons. No run has yet happened on its own schedule — check
  `state/learning/state.json` after 2026-11-12 05:00.

## Workflow failure taxonomy

`legal_helper/citations/trajectory.py` gives every workflow failure event a
subclass across two layers — `substantive` (the legal content is wrong) and
`procedural` (the agent misbehaved). `log_workflow_event` attaches the tag
automatically, so **add new failure events to `EVENT_SUBCLASSES` rather than
tagging at the call site**; progress events (`*_started`, `*_finished`)
deliberately have no entry. `profile()` aggregates a run and reports the
layers separately — a run with procedural failures and zero substantive ones
is the right-answer-wrong-reason case, and summing them would hide it.

## Claude Code as the engine (provider `claude_code`)

- **Since 2026-11-01 the default provider is `claude_code`** (`config.yaml`).
  `claude-agent-sdk` runs the `claude` CLI signed in with the user's claude.ai
  subscription, and Claude Code's own loop answers the turn.
  `ClaudeCodeExecutor.stream` has `WorkflowExecutor.stream`'s signature; the
  server picks one by provider. `openai` / `anthropic` still run the author
  loop on API keys and stay selectable per chat.
- **Claude Code's tools come first.** WebSearch / WebFetch, Read / Write /
  Edit / Glob / Grep, Bash, TodoWrite, Agent, Skill, ToolSearch
  (`runtime.BUILTIN_TOOLS`). The legal tools Claude Code has no equivalent for
  are an in-process MCP server `legal` (`tools.legal_tool_server`:
  `author_tool_surface` minus `REPLACED_TOOLS` — `load_skill` /
  `read_skill_file` → Skill + Read, `run_workflow` → Agent, `create_deck` /
  `run_procedure` → the `deck-builder` sub-agent or the skill with Bash), named
  `mcp__legal__<tool>`, result-budgeted and render-locked as on the other path.
  Every discovered skill (in-tree methods, ppt-master, gongwen) is a skill of
  a generated plugin `legal` under `state/claude_code/plugin/` (symlinks,
  refreshed each turn), so `legal:<skill>`; `skills=` lists them, never `"all"`
  (that admits the CLI's bundled coding skills).
- **Nothing from the filesystem loads into the session**: `setting_sources=[]`,
  `strict_mcp_config`, a custom system prompt (`prompt.author_system_prompt`:
  the author's playbook, contracts and method list, with the tool section
  rewritten), `permission_mode="dontAsk"` with an explicit allowlist. This
  repository's CLAUDE.md and the user's own Claude Code setup never reach a
  legal answer.
- **The CLI's environment is scrubbed** (`runtime.subprocess_env`): every
  variable named like a credential is blanked (Bash runs there; the legal
  tools run in-process and keep them), `ANTHROPIC_API_KEY` is blank so the
  claude.ai login is used (`claude_code_session.auth` = `subscription`; the UI
  warns otherwise), and `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` /
  `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND` are set: by default the Agent tool
  started specialists in the background, the turn ended at the first result
  saying "the agents are running", and closing the client killed them.
- **Each chat resumes its own Claude Code session.** The session id is stored
  on the answer (`cc_session_id`) and resumed when the previous answer came
  from `claude_code`; otherwise (first turn, a provider switch, a session that
  no longer exists → `claude_code_resume_failed`) a fresh session gets the
  chat digest, its summary rebuilt from the transcript at that moment
  (`fresh_memory`; a `claude_code` turn keeps no per-turn summary). The
  working directory is the chat's deliverables folder: a file
  at its top level is delivered; scratch work goes under `_work/`.
- **A resumed session past its one-hour cache re-caches its whole context;
  idle compaction prevents that** (`claude_code/idle.py`). Measured
  2026-11-01..17: 30 of 211 turns resumed a session more than an hour after
  the previous turn and re-cached ~298K tokens each — 37% of the
  API-equivalent spend. Claude Code itself compacts an idle session at 90% of
  the cache's life (≥ 200K tokens), but that timer lives in the CLI, which the
  harness stops at every turn's end, so it never fired. The harness keeps the
  timer instead: a turn that ends at ≥ `claude_code_idle_compact_min_tokens`
  (200K; 0 = off) on a 1h cache (`_Translator.cache_ttl`, from the writes'
  `ephemeral_1h_input_tokens`) and not near a limit arms it; 54 minutes later
  the session is resumed with `/compact` plus legal keep-instructions
  (`idle.COMPACT_INSTRUCTIONS`), its prefix built by the same
  `_session_parts` so the context is a cache read. Every turn calls
  `idle.claim` first — a pending timer is cancelled and a running compaction
  stopped — so two CLIs never drive one session. The outcome is a
  `context_compaction` event with `reason: claude_code_idle_compact` (not
  shown in the UI). Replayed on the recorded turns: 19 compactions, 15 later
  resumed, ~$6 spent against ~$50 of re-caching avoided. A restart drops the
  timers. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (tokens) would move the CLI's own
  auto-compaction (967K of 1M) earlier; it is not set — at 400K it would save
  ~9% of reads, almost all in two long document chats that lean on their
  history.
- **Sub-agents** (`prompt.agents`): `legal-specialist` (research bundle under
  the specialist contract, effort of the `specialist` role) and `deck-builder`
  (ppt-master, effort of the `deck` role, `--dir _work/decks`, copies the
  .pptx to the top level). Depth is one.
- **Events** (`executor._Translator`): the same stream as the author loop —
  text segmented into commentary and answer through `AnswerLinter`, `reasoning`
  per thinking block, every call as `local_tool_call_started` / `_finished` by
  `call_id` (prefix stripped), an Agent call's own calls nested by `task_id` /
  `parent_call_id` with `agent_delta` progress — plus Claude Code's states:
  `claude_code_session`, `todo_list` (TodoWrite, shown as the plan card, not a
  tool row), `claude_code_status` (compacting / retrying, transient),
  `context_compaction` with `reason: claude_code_auto_compact`, `rate_limit`
  (persisted on change) and `plan_usage`. UI:
  `components/parts/ClaudeCodeParts.tsx`, the Agent tool in `ProcedureCard`.
- **On a flat-rate plan the usage that counts is the plan's limits**, not
  tokens or dollars. They come from the CLI's `get_usage` control request —
  what `/usage` shows: plan type, each limit window's percent and reset time,
  extra-usage credits (`runtime.normalize_plan_usage`). The SDK has no public
  method for it (0.2.176), so it goes through `client._query._send_control_request`;
  the login token never leaves the CLI. It is read after every turn on the
  same client (`plan_usage` event; the chat shows a notice only when a limit
  is not at `normal` severity) and by `/api/usage` (`subscription`, at most
  `PLAN_USAGE_MAX_AGE_S` old), which the usage panel shows above the
  API-price figures. The `rate_limit` event's `utilization` came back empty
  on every turn measured — do not use it as the usage figure.
  **Not every limit is the helper's.** A `weekly_scoped` row caps one model
  (`scope.model.display_name`, e.g. "Fable"); `is_active` is only the
  server's headline pick for a one-number indicator, not "in force".
  `runtime.with_applies` marks a row `applies: false` when it is scoped to a
  model the helper does not run (the turn's model for the chat notice, the
  offered `claude_code` models for the panel); the UI greys it and keeps it
  out of the notice. Filtering on `is_active` hid `weekly_all` and showed the
  Fable cap at 100% as the plan's usage (2026-11-15).
- **Usage**: one ledger row per model per turn with provider `claude_code`;
  `month_summary` keeps them out of `estimated_cost_usd` and reports their
  list-price value as `subscription_equivalent_usd`. A resumed session's
  `model_usage` and `total_cost_usd` are the session's running totals, so a
  row is the difference from the session's previous figures
  (`runtime.session_usage_delta`, kept in `state/claude_code/session_usage.json`);
  a session resumed without earlier figures records the turn's own main-model
  usage. Rows before 2026-11-17 are running totals and overstate their months
  several-fold. Titles and summaries go
  through `provider.ClaudeCodeProvider.run` (no tools, not persisted); its
  `stream` / `tool_runner` raise — nothing else may build a `claude_code`
  provider for a tool loop.
- **The SDK is pinned and upgraded by procedure** (`scripts/upgrade_agent_sdk.md`).
  claude-agent-sdk bundles the CLI that runs every turn — a new CLI every two
  or three days — so its version is exact in requirements.txt and
  pyproject.toml. `scripts/agent_sdk_changes.py` prints everything that
  changed (SDK notes, SDK commits, the whole CLI changelog between the bundled
  versions; read it all, no keyword filter); the new version is staged with
  `pip install --target`, checked offline (`tests/test_claude_code_contract.py`)
  and live at zero quota (`scripts/agent_sdk_check.py`: control requests only,
  no model call — legal tools, context overhead, compaction threshold, plan
  usage, login and its expiry), smoke-tested only with the user's consent
  (plan quota), and switched with a restart. Notes per upgrade:
  `docs/sdk_upgrades/`. The claude.ai login the CLI uses expires
  (`loginExpiresAt`; 2026-11-29 on the 11-09 check); after that every
  `claude_code` turn fails until `claude auth login` is run again.
- Verified live 2026-11-01 (Opus 5.5, subscription): a cited answer with a
  Word deliverable rendered and re-rendered to one page, two parallel
  specialists merged (18 and 26 calls), a resumed follow-up, resume fallback,
  cancel mid-turn, the plan card and chain in the UI.

## Provider parity contract

- Both `claude-opus-5-5` and `gpt-6.1-sol` (the primaries, and the only high-effort models offered) must work end-to-end on every change.
- **The default is `gpt-6.1-sol`** (`provider: openai` in config.yaml, back on 2026-10-27 at the user's request). From 2026-10-16 to 10-27 it was `claude-opus-5-5`: on gpt-6.1-sol, follow-up legal answers ran 7.8–10.5 negations per 1,000 characters and retreated from their own answers when asked "why", with or without the harness prompt; Opus and Sonnet held their answers (replayed 3 runs per arm). "新对话" starts from the server's defaults, not from the chat viewed last. Existing chats keep their model until switched in the picker; a switch mid-chat works, since history travels as the digest.
- Fast/lightweight tier: `claude-sonnet-5` and `gpt-6-luna` (there is no `gpt-6.1-luna`); on `claude_code`, `claude-sonnet-5-5` (titles and the rolling summary; Claude Code's own internal model calls are its business). There is no bare `gpt-6` or `gpt-6.1` alias — always name the variant.
- **Per-model OpenAI request capabilities are tables, from live probes** (`openai_provider.OPENAI_REASONING_EFFORTS`, `OPENAI_VERBOSITY_MODELS`, `OPENAI_EXPLICIT_CACHE_MODELS`, 2026-10-07). `gpt-6.1-sol` takes low / medium / high / xhigh / max and rejects `none` / `minimal`; `gpt-6-luna` takes `none` too but not `minimal`. Omitting `reasoning` runs **both** at medium — so omitting it for `none` made every `none` luna call (chat titles among them) reason at medium. `reasoning_effort_for` sends the nearest level the model accepts (`none` → `low` on sol, `none` as-is on luna); for a model missing from the table it omits `none` / `minimal` and sends anything else as given. **Add a new model's row when you add the model.** `text.verbosity` is sent only to models in the verbosity table.
- **Retired 2026-09-22:** `claude-opus-5`, `claude-opus-4-8`, `claude-opus-4-7`, `claude-haiku-4-5`, and the whole `gpt-5.6` family (terra / sol / luna). **Retired 2026-10-07:** `gpt-6-sol`, superseded by `gpt-6.1-sol` (same $2.00/$10.00; cached input $0.10 against $0.20). The reasons are in `config.RETIRED_MODELS`. They stay priced in `usage.DEFAULT_PRICING` and windowed in `context._WINDOWS` so historical ledger months still replay.
- **Anthropic thinking is adaptive, never `budget_tokens`.** Every offered Claude model rejects `thinking: {type: "enabled"}` with a 400. `anthropic_provider._thinking_kwargs` maps the shared effort dial onto `thinking: {type: "adaptive", display: "summarized"}` + `output_config.effort`, on `tool_runner` as well as `stream`. `none` maps to `low` effort because Opus 5.5 cannot disable thinking at all. `display` must be set: Opus 5.5 and Sonnet 5 default to `omitted`, which streams empty thinking text.
- **A response's independent read-only tool calls run side by side**, on both providers (`providers/tool_exec.py`; the Anthropic runner's `_generate_tool_call_response` is replaced to get there). What may overlap is declared in `tool_policy` — `CONCURRENT_SAFE_TOOLS`, every connector in `connectors.REGISTRY`, tools of the `READ_ONLY_MCP_SERVERS` — never inferred from `is_mutating`: renders mutate nothing yet share PDFium, which is not thread-safe, so they sit in a `CONCURRENCY_GROUPS` group whose members never overlap (process-wide, across sub-agents too). Anything undeclared is a barrier that runs alone, in order. Started/finished events still go out in call order — the UI pairs them first-in, first-out per tool — and worker threads get a copy of the caller's contextvars, without which their events and usage attribution vanish.
- **Progress before results:** both providers emit `tool_progress` (`{tool_name, call_id, chars_so_far, agent}`, throttled to one per 250 ms per call, silent for calls that finish streaming inside that) while a call's arguments are still being written, and `hosted_tool_progress` (`status` searching / completed, plus `query` / `url` when known) when the provider reports a hosted search. Both are transient previews like `reasoning_delta`: emit them, never persist them per tick. `claude-sonnet-5` is the fast *model* but not the fast *compaction tier*: it has a 1M window and frontier-class quality, so `is_fast_tier` deliberately excludes it.
- `gpt-5.5` is **retired from the high-effort list** (2026-09-11): at verified list prices it is $5.00/$30.00 against Terra's $2.00/$12.00 for the same work, and it was 5.7% of September requests but 55% of real spend. It stays in `usage.DEFAULT_PRICING` so historical ledger months still replay — do not put it back in `OPENAI_HIGH_EFFORT_MODELS`.
- **Retirement is enforced at load, not only at selection.** A chat freezes its
  model at creation (`ChatStore.default_settings`) and re-applies it on every
  later run, so editing the tuples above only ever reached *new* chats — 85 of
  236 chats were still pinned to `gpt-5.5` on 2026-09-21, and 18 requests billed
  at its rates after the retirement date. `Settings.resolve_model_for_provider`
  collapses anything outside `offered_models_for_provider` (high-effort tier +
  fast tier + the `config.yaml` pin) to the user's configured model, and it runs
  in three places: `ChatStore._normalized_settings` (write path),
  `ChatStore._migrate_unoffered_models` (one-time rewrite at open), and
  `server._settings_for_chat` (the run itself). Substitutions emit a
  `model_selection_migrated` event. **Retiring a model means removing it from
  the tuple and nothing else** — the allowlist does the rest. Never read a
  persisted model, jurisdiction or pack straight into a run without resolving it
  against live policy first.
- MCP tools are surfaced as **plain function tools** to both SDKs; never use Anthropic's `mcp_servers` parameter or OpenAI's Responses-API `mcp` field as the only path.
- Hosted `web_search` / `web_fetch` already at parity; do not touch.
- **Claude's web citations become inline links.** A cited text block's `citations_delta` events carry the URL; the text deltas carry none of it, so `anthropic_provider._citation_chips` appends `([domain](url))` when the block ends — the chip OpenAI's search answers already carry, which the answer lint collapses and moves onto sources lines. A `web_fetch` citation has no URL and gets no chip.
- RAG is local (bge-m3 + Qdrant); no provider API in the retrieval hot path.

## Legal research layer

- **Three tools reach every jurisdiction's official databases**
  (`research/tools.py`): `legal_sources(jurisdiction)` lists the sources,
  `legal_search(jurisdiction, query, kind, mode, source, filters)` finds
  documents (`keyword`, `fulltext`, `semantic` — native where the source has
  it, else its results re-ranked by the local bge reranker), and
  `legal_fetch(ref, section, query, offset)` reads one: outline, one provision
  by its own label (第128条, Article 9, s 58, 제3조, Điều 5, [45] for a
  judgment paragraph), a range ("第128条-第130条"), or the passages matching a
  query by keyword and/or meaning. A hit's `ref` is `<source>:<native id>`.
  They replaced the per-source tools (`flk_npc_*`, `eurlex_*`, `ecfr_*`,
  `federal_register_*`, `govinfo_*`, `courtlistener_*`, `ethiopia_law_*`,
  `legal_source_search`, `faa_title14_search`) and the first-party
  CourtListener / GovInfo MCPs on 2026-11-04.
- **An adapter is a `Source` subclass** in `research/sources/<code>.py`
  exporting `SOURCES`: `search()` and `fetch()` only; provisions, ranges,
  in-document search, caching and the tool surface are shared. It declares
  `jurisdictions`, `kinds`, `modes`, `languages`, `auth_env` (a missing key
  reports `needs key`, never an empty result), `coverage` (what the model
  reads in the catalogue) and a `probe`. A failure to look raises
  `SourceUnavailable` — "nothing found" and "could not look" must never read
  the same. Modules starting with `_` hold shared helpers.
- **A module is live only once listed in `registry.ENABLED_MODULES`**, after
  its live probe passes; `LEGAL_HELPER_RESEARCH_MODULES=a,b` enables more in a
  test process. A module that fails to import is reported, not fatal.
- **Every source is probed live at `serve` startup** (`research/health.py`:
  search, fetch, one provision) and the result logged
  (`research sources: ok N | not working: …`) and written to
  `state/legal_docs/health.json`; `python -m legal_helper.research.health
  [CN EU …]` runs it by hand. Until 2026-11-04 nothing checked a live source:
  EUR-Lex judgments 404'd from July to October, CourtListener snippets were
  empty from day one, and the model silently fell back to web pages.
- **Text keeps its lines** (`textify.py`); PDFs, Word, OFD go through the one
  reader (`documents.intake.read_any`, OCR for image-only pages; its Markdown
  bold and `[Header]` lines are stripped so headings start lines). Fetched
  documents are cached under `state/legal_docs/` (legislation 3 days,
  judgments 30); bulk indexes (TW, VN, HK, CA, California) under
  `state/legal_docs/index/<source>/`.
- **Provisions are found by label first, then by key** (`sections.find_section`):
  "Article 71-2", "Supplementary Provisions", "المادة 1 مكرر" match as written;
  "71-2" and "71.2" are one key; a hyphen is read as a range only when the
  whole label matches nothing. A source whose format carries structure passes
  `LegalDoc.sections` (with an optional `caption`, shown in the outline).
  Bare-number headings ("2. Definitions") are cut only when the document sets
  `metadata["bare_section_numbers"]` (Ethiopia): numbered list items look the
  same and produced 985 false sections in an Indonesian statute.
- **The prompt names each jurisdiction's databases** (`registry.coverage_line`):
  given only codes, Opus decided "Japan, Korea and Taiwan aren't covered" and
  went to WebFetch.
- **Coverage decisions (2026-11-04):** no UK case law (the Open Justice
  Licence bars computational analysis without a licence the user declined to
  seek; judgments are under it wherever hosted), no Korean DRF key (the
  keyless law.go.kr source serves), BC Laws off (robots allows only
  Google/Bing), Victoria search-only and Malaysian legislation absent
  (robots / signed links), Taiwan and Vietnam court sites unreachable from
  this host.
- **2026-11-11:** the Philippine Supreme Court's E-Library and
  sc.judiciary.gov.ph answer 403 at their firewalls (Radware, CloudFront) to
  every request from this host, robots.txt included — `ph.elibrary` is out of
  `SOURCES` (class kept) and `ph.lawphil_sc` (Lawphil's `/api/public/jurisprudence`,
  ~67K decisions, caption search) serves instead. Malaysia's eJudgment search
  hits the court database's 30 s limit (HTTP 500, on the portal's own page
  too) while its plain listing still answers, so `my.ejudgment` searches a
  local catalogue of that listing, crawled month by month in the background
  (newest first, one request at a time, resumable, an flock so one crawler
  per state dir; ~1,700 pages, about a day the first time;
  `LEGAL_HELPER_MY_CATALOGUE=0` stops it) and tries the live search only
  while the catalogue is incomplete, resting 15 min after a failure. Brazil
  (`br`): `br.normas` (search: the Senado's sigen catalogue behind
  normas.leg.br, plus the Senado register `dadosabertos/legislacao/lista` for
  acts the catalogue lacks — numbered decrees; text: normas.leg.br's
  "Compilação Monovigente" HTML at `/api/public/binario/<id>/texto` — the
  record lists it under `/api/binario/`, which 404s), `br.stf` (the
  jurisprudencia.stf.jus.br Elasticsearch API, full DSL), `br.stj` (SCON
  HTML in ISO-8859-1; it answers with its empty form unless `O`, `i`, `l`
  and `numDocsPagina` are sent). Planalto resets connections; LexML is behind
  the Senado's bot check.
- **Source-specific facts that cost time:** flk's `download/pc` returns a
  presigned public OBS link (`url`; `urlIn` is intranet). Cellar needs
  `Accept: application/xhtml+xml, text/html;q=0.9` (judgments exist only as
  XHTML). Pre-1999 EU regulations are NUMBER/YY ("2027/97" = 31997R2027).
  eCFR search needs `date=current`. CourtListener's free tier is 5 requests a
  minute, 50 an hour, 125 a day: its source paces itself and reuses search
  metadata so a fetch costs one request.

## Citation rule

Every answer that states law ends with exactly one `## Sources` (or `## 资料来源`) section. Each entry must include a pinpoint marker (条款, article, section, §, paragraph, page). The author contract (`answer_contract.author_rules`) requires it and the citation audit checks it when `enable_cite_check` is on; do not bypass either. When a pinpoint genuinely cannot be obtained, write `pinpoint unavailable` / `无法获得具体条款` explicitly.

## PRC citation lookup — PKULaw MCP is the primary source

PKULaw exposes nine MCP sub-services (all share `PKULAW_API_TOKEN` as an
`Authorization: Bearer` token; the console token of 2026-11-04 is accepted by
eight — `assistant/mcp-pkulaw-search` answers 401, most likely an unsubscribed
service). The research layer reaches four of them as source `cn.pkulaw`
(article and law semantic search, any 条 or range of 条 by title — 部门规章
included —, 类案 semantic search, case lists); the whole statute, every
version and its status come from 国家法律法规数据库 (source `cn.flk`, the
database's own Word file). Specialists and the citation audit also hold the
raw sub-services, listed live (`mcp/known_tools.py` is only the fallback).
**The gateway renames tools without notice**: between 2026-11-05 and 11-09
every tool and argument changed (`search_article` → `search_law_articles` /
`search_laws`, `get_law_item_content` → `get_law_article` /
`get_law_articles_by_range`, `search_case` → `search_cases`, `get_case_list`
→ `search_cases_by_keyword`, snake_case arguments). An unknown tool now
raises `SourceUnavailable` naming what the service lists, so the next rename
shows in the probe and the search result instead of as empty hits.

| Need | Primary | Fallback |
|---|---|---|
| Statute semantic / keyword | `legal_search` CN — `cn.pkulaw` first (incl. 部门规章), then `cn.flk` | hosted web |
| A 条's current text | `pkulaw_fatiao` → `get_law_article` (or a `cn.pkulaw` article hit) | `legal_fetch` of `cn.flk` (`section="第N条"`) |
| Whole national statute, every version, its status (official text) | `legal_fetch` of `cn.flk` | `pkulaw_fatiao` per 条 |
| 司法案例 (semantic) | `pkulaw_case_search` → `search_cases` | none public |
| 司法案例 (keyword list) | `pkulaw_case_list` → `search_cases_by_keyword` | none public |
| 案号 extract + normalize | `pkulaw_anhao` → `recognize_case_numbers` | `citations/prc.py` regex |
| 法条 extract + traceback in a draft | `pkulaw_law_recognition` → `recognize_law_citations` | `citations/prc.py` regex |
| Citation chain anti-hallucination | `pkulaw_citation_validator` → `verify_law_citations` | manual eyeball |
| Hyperlink finished prose | `pkulaw_doc_link` → `add_law_links` | manual |
| Broad NL legal Q (statutes + cases + 检察文书 + 律所文章 + papers) | `pkulaw_nl_search` → `ai_pkulaw_search` | `legal_search` CN `mode="semantic"` + hosted web |

`legal_helper/citations/prc.py` handles 案号, 法释, 国函, 国办发, 部令, and
statute pinpoints by regex (still useful for fast, offline extraction).
There is no PRC analog to `eyecite`; this regex extractor remains the working
state of the art.

## Language rule

User-facing input/output language follows the user's language. **Internal reasoning, sub-agent tool calls, and author-to-specialist messages may use whichever language best fits the material** — pick freely as the work demands (e.g., 中文 when reasoning over PRC statutes and 案例, English for US/EU sources); do not force mid-pipeline translation. Quote primary sources in their original language; add a translation when the user-facing language differs.

## Common commands

```
conda activate llm
python -m legal_helper run --task "Review this NDA" --input examples/general/sample_commercial_nda.md   # --task is the user's message
python -m legal_helper run --domain-pack aviation --task "Review this aircraft lease" --input examples/aviation/sample_aircraft_lease.md
python -m legal_helper chat
python -m legal_helper serve --port 8010
npm run build                            # the web UI, into legal_helper/webui_dist/ (what serve serves)
python -m legal_helper.rag.ingest --collection aviation --source caac_ccar
python -m pytest -q                      # always `python -m`: bare `pytest` resolves
                                         # to base's interpreter and dies at collection
python -m pytest -q tests/test_decks.py tests/test_diagrams.py  # the deck path and diagram pictures
dot -V && d2 --version                   # diagram engines; d2 is optional
python -c "from legal_helper.skills import list_skills; print([s['name'] for s in list_skills()])"
```

## Testing

- `python -m pytest -q tests/test_skill_anatomy.py` — anatomy contract: each SKILL.md <100 lines, frontmatter valid, referenced files exist.
- `python -m pytest -q tests/test_provider_parity.py` — Anthropic and OpenAI see identical tool surface and equivalent results.
- `python -m pytest -q tests/test_tool_budget.py tests/test_context.py tests/test_turn_compaction.py` — per-result budgets, the turn ceiling, and in-turn clearing (no caps; server-side on Anthropic).
- `python -m pytest -q tests/test_tool_exec.py tests/test_stream_release.py` — concurrent tool calls (order, barriers, groups, contextvars) and the stream closing at `done` with housekeeping behind it.
- `python -m pytest -q tests/test_author_loop.py tests/test_verified_synthesis.py tests/test_runs.py` — one author stream per turn, methods on demand, audit-then-reveal, and the durable run record.
- `python -m pytest -q tests/test_decks.py tests/test_external_skill_install.py` — `create_deck` on a fake ppt-master run: the self-contained task, the `_decks/` workspace, export verification, progress events, and that it is on every authoring surface; and a symlinked skill install driving its own scripts.
- `python -m pytest -q tests/test_procedures.py` — `run_procedure` on a fake procedure run: only named deliverables reach the chat, never over a delivered file, and the tool is offered only while a non-deck procedure is installed.
- `python -m pytest -q tests/test_diagrams.py tests/test_document_quality.py tests/test_docx_layout.py` — Mermaid parsed and drawn by Graphviz, the output linter (groups, table overflow), and the DOCX table/indent contract.
- `python -m pytest -q tests/test_skill_runtime.py` — skill discovery and, more importantly, the containment of `write_text_file` / `run_skill_script`: escapes out of `outputs/` and out of a skill directory are asserted, not assumed.
- `python -m pytest -q tests/test_docx_prc_output.py tests/test_pdf_prc_output.py tests/test_xlsx_writer.py tests/test_document_lint_prc.py tests/test_document_tools_prc.py tests/test_skill_resources_and_gongwen.py` — PRC page/footer, list restarts, disclaimer-in-properties, the Markdown front end, templates, GB/T 9704 (checked by the staged gongwen verifier when present), stored formula values, and the Word/PDF/XLSX lint.
- `npm run typecheck` and `npm test` (vitest) — the UI's types and the SSE translator.
- The suites were not re-run after the 2026-10-14 one-author-loop rewrite: re-measure the pass/fail baseline before calling any failure a regression.
- Live smoke once per provider per major change: `MODEL_PROVIDER=anthropic` then `MODEL_PROVIDER=openai`.
