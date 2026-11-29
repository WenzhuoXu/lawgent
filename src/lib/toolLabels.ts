/**
 * Human-readable tool labels in the interface language. The UI never shows
 * raw snake_case tool names; an unlisted tool falls back to its name in title
 * case.
 */

import { locale } from "@/i18n";

type LabelEntry = { verb: string; running: string };

/** A label in English and Chinese; the interface language picks one. */
function L(enDone: string, enRunning: string, zhDone: string, zhRunning: string): LabelEntry {
  return locale === "zh" ? { verb: zhDone, running: zhRunning } : { verb: enDone, running: enRunning };
}

export const TOOL_LABELS: Record<string, LabelEntry> = {
  // Claude Code's own tools (provider claude_code).
  WebSearch: L("Searched the web", "Searching the web…", "搜索网页", "正在搜索网页…"),
  WebFetch: L("Fetched web page", "Fetching web page…", "读取网页", "正在读取网页…"),
  Read: L("Read file", "Reading file…", "读取文件", "正在读取文件…"),
  Write: L("Wrote file", "Writing file…", "写入文件", "正在写入文件…"),
  Edit: L("Edited file", "Editing file…", "修改文件", "正在修改文件…"),
  MultiEdit: L("Edited file", "Editing file…", "修改文件", "正在修改文件…"),
  Glob: L("Listed files", "Listing files…", "列出文件", "正在列出文件…"),
  Grep: L("Searched files", "Searching files…", "搜索文件内容", "正在搜索文件内容…"),
  Bash: L("Ran command", "Running command…", "运行命令", "正在运行命令…"),
  Skill: L("Loaded method", "Loading method…", "加载方法", "正在加载方法…"),
  ToolSearch: L("Searched tools", "Searching tools…", "查找工具", "正在查找工具…"),
  Agent: L("Sub-agent", "Sub-agent running…", "子智能体", "子智能体运行中…"),
  Task: L("Sub-agent", "Sub-agent running…", "子智能体", "子智能体运行中…"),
  TodoWrite: L("Updated plan", "Updating plan…", "更新计划", "正在更新计划…"),
  fetch_url_to_artifact: L("Downloaded file", "Downloading file…", "下载文件", "正在下载文件…"),
  read_document: L("Read document", "Reading document…", "读取文档", "正在读取文档…"),
  write_pdf: L("Generated PDF", "Generating PDF…", "生成 PDF", "正在生成 PDF…"),
  write_docx: L("Generated DOCX", "Generating DOCX…", "生成 Word", "正在生成 Word…"),
  create_deck: L("Built presentation (ppt-master)", "Building presentation (ppt-master)…", "制作演示文稿", "正在制作演示文稿…"),
  run_workflow: L("Multi-agent workflow", "Running the workflow…", "多智能体工作流", "多智能体工作流运行中…"),
  load_skill: L("Loaded method", "Loading method…", "加载方法", "正在加载方法…"),
  read_skill_file: L("Read method reference", "Reading method reference…", "读取方法参考", "正在读取方法参考…"),
  load_pack: L("Loaded domain pack", "Loading domain pack…", "加载领域包", "正在加载领域包…"),
  tool_search_call: L("Searched tools", "Searching tools…", "查找工具", "正在查找工具…"),
  tool_search_tool_bm25: L("Searched tools", "Searching tools…", "查找工具", "正在查找工具…"),
  tool_search_tool_result: L("Tool search results", "Reading tool search results…", "工具查找结果", "正在读取工具查找结果…"),
  run_procedure: L("Ran document procedure", "Running document procedure…", "运行文书流程", "正在运行文书流程…"),
  redline_docx: L("Wrote tracked changes", "Writing tracked changes…", "写入修订痕迹", "正在写入修订痕迹…"),
  compare_docx: L("Compared documents", "Comparing documents…", "比对文档", "正在比对文档…"),
  compute_period: L("Computed deadline", "Computing deadline…", "计算期限", "正在计算期限…"),
  render_flowchart_image: L("Drew diagram", "Drawing diagram…", "绘制图表", "正在绘制图表…"),
  web_search: L("Searched the web", "Searching the web…", "搜索网页", "正在搜索网页…"),
  web_fetch: L("Fetched web page", "Fetching web page…", "读取网页", "正在读取网页…"),
  web_search_call: L("Searched the web", "Searching the web…", "搜索网页", "正在搜索网页…"),
  file_search_call: L("Searched vector files", "Searching vector files…", "检索向量文件", "正在检索向量文件…"),
  web_search_tool_result: L("Search results", "Reading search results…", "搜索结果", "正在读取搜索结果…"),
  web_fetch_tool_result: L("Fetched page", "Reading page…", "已读取网页", "正在读取网页…"),
  extract_clauses: L("Extracted clauses", "Extracting clauses…", "提取条款", "正在提取条款…"),
  extract_citations: L("Extracted citations", "Extracting citations…", "提取引证", "正在提取引证…"),
  validate_citations: L("Validated citations", "Validating citations…", "校验引证", "正在校验引证…"),
  retrieve_legal: L("Retrieved from corpus", "Retrieving from corpus…", "检索本地语料", "正在检索本地语料…"),
  legal_sources: L("Listed legal databases", "Listing legal databases…", "列出法律数据库", "正在列出法律数据库…"),
  legal_search: L("Searched legal databases", "Searching legal databases…", "检索法律数据库", "正在检索法律数据库…"),
  legal_fetch: L("Read legal text", "Reading legal text…", "读取法律文本", "正在读取法律文本…"),
  drs_search: L("Searched FAA DRS", "Searching FAA DRS…", "检索 FAA DRS", "正在检索 FAA DRS…"),
  drs_fetch: L("Fetched DRS document", "Fetching DRS document…", "读取 DRS 文件", "正在读取 DRS 文件…"),
  easa_ad_search: L("Searched EASA ADs", "Searching EASA ADs…", "检索 EASA 适航指令", "正在检索 EASA 适航指令…"),
  easa_ad_fetch: L("Fetched EASA AD", "Fetching EASA AD…", "读取 EASA 适航指令", "正在读取 EASA 适航指令…"),
  easa_ear_index: L("Indexed EASA rules", "Indexing EASA rules…", "索引 EASA 规章", "正在索引 EASA 规章…"),
  aviation_source_search: L("Aviation source lookup", "Aviation source lookup…", "航空来源查询", "正在查询航空来源…"),
  ccar_search: L("Searched CAAC", "Searching CAAC…", "检索民航规章", "正在检索民航规章…"),
  ccar_fetch: L("Fetched CAAC document", "Fetching CAAC document…", "读取民航文件", "正在读取民航文件…"),
  caac_local_search: L("Searched local CAAC corpus", "Searching local CAAC corpus…", "检索本地民航语料", "正在检索本地民航语料…"),
  caac_local_fetch: L("Fetched local CAAC document", "Fetching local CAAC document…", "读取本地民航文件", "正在读取本地民航文件…"),
  ecaa_fetch: L("Read ECAA document", "Reading ECAA document…", "读取 ECAA 文件", "正在读取 ECAA 文件…"),
  ecaa_index: L("Indexed ECAA documents", "Indexing ECAA documents…", "索引 ECAA 文件", "正在索引 ECAA 文件…"),
  run_skill_script: L("Ran procedure script", "Running procedure script…", "运行流程脚本", "正在运行流程脚本…"),
  write_text_file: L("Wrote file", "Writing file…", "写入文件", "正在写入文件…"),
  list_skill_dir: L("Listed procedure files", "Listing procedure files…", "列出流程文件", "正在列出流程文件…"),
  pkulaw_law_search__search_law_articles: L("PKULaw · article search (semantic)", "PKULaw · article search (semantic)…", "北大法宝 · 法条检索（语义）", "北大法宝 · 法条检索（语义）…"),
  pkulaw_law_search__search_laws: L("PKULaw · law search (semantic)", "PKULaw · law search (semantic)…", "北大法宝 · 法规检索（语义）", "北大法宝 · 法规检索（语义）…"),
  pkulaw_fatiao__get_law_article: L("PKULaw · read article", "PKULaw · read article…", "北大法宝 · 法条精读", "北大法宝 · 法条精读…"),
  pkulaw_fatiao__get_law_articles_by_range: L("PKULaw · read articles", "PKULaw · read articles…", "北大法宝 · 连续法条", "北大法宝 · 连续法条…"),
  pkulaw_case_search__search_cases: L("PKULaw · case search (semantic)", "PKULaw · case search (semantic)…", "北大法宝 · 司法案例检索（语义）", "北大法宝 · 司法案例检索（语义）…"),
  pkulaw_case_list__search_cases_by_keyword: L("PKULaw · case search (keyword)", "PKULaw · case search (keyword)…", "北大法宝 · 司法案例检索（关键词）", "北大法宝 · 司法案例检索（关键词）…"),
  pkulaw_anhao__recognize_case_numbers: L("PKULaw · case numbers", "PKULaw · case numbers…", "北大法宝 · 案号识别", "北大法宝 · 案号识别…"),
  pkulaw_law_recognition__recognize_law_citations: L("PKULaw · find citations", "PKULaw · find citations…", "北大法宝 · 法条识别", "北大法宝 · 法条识别…"),
  pkulaw_citation_validator__verify_law_citations: L("PKULaw · verify citations", "PKULaw · verify citations…", "北大法宝 · 引证核验", "北大法宝 · 引证核验…"),
  pkulaw_doc_link__add_law_links: L("PKULaw · link citations", "PKULaw · link citations…", "北大法宝 · 文档关联", "北大法宝 · 文档关联…"),
  pkulaw_nl_search__ai_pkulaw_search: L("PKULaw · natural-language search", "PKULaw · natural-language search…", "北大法宝 · 自然语言检索", "北大法宝 · 自然语言检索…"),
};

/**
 * Tools retired on 2026-11-04 (replaced by legal_search / legal_fetch), and
 * PKULaw's tool names before its gateway renamed them. No code calls them any
 * more; the labels stay only so chats recorded before then still render their
 * steps by name.
 */
const RECORDED_ONLY_LABELS: Record<string, LabelEntry> = {
  faa_title14_search: L("Searched 14 CFR", "Searching 14 CFR…", "检索 14 CFR", "正在检索 14 CFR…"),
  ecfr_search: L("Searched eCFR", "Searching eCFR…", "检索 eCFR", "正在检索 eCFR…"),
  federal_register_search: L("Searched Federal Register", "Searching Federal Register…", "检索联邦公报", "正在检索联邦公报…"),
  govinfo_search: L("Searched GovInfo", "Searching GovInfo…", "检索 GovInfo", "正在检索 GovInfo…"),
  courtlistener_search: L("Searched case law", "Searching case law…", "检索判例", "正在检索判例…"),
  eurlex_search: L("Searched EUR-Lex", "Searching EUR-Lex…", "检索 EUR-Lex", "正在检索 EUR-Lex…"),
  flk_npc_search: L("Searched the National Laws Database", "Searching the National Laws Database…", "检索国家法律法规数据库", "正在检索国家法律法规数据库…"),
  flk_npc_fetch: L("Fetched NPC statute", "Fetching NPC statute…", "读取国家法律法规数据库", "正在读取国家法律法规数据库…"),
  legal_source_search: L("Legal source lookup", "Legal source lookup…", "法律来源查询", "正在查询法律来源…"),
  courtlistener_fetch: L("Read court opinion", "Reading court opinion…", "读取判决", "正在读取判决…"),
  ecfr_fetch: L("Read eCFR section", "Reading eCFR section…", "读取 eCFR 条文", "正在读取 eCFR 条文…"),
  federal_register_fetch: L("Read Federal Register document", "Reading Federal Register document…", "读取联邦公报", "正在读取联邦公报…"),
  govinfo_fetch: L("Read GovInfo document", "Reading GovInfo document…", "读取 GovInfo 文件", "正在读取 GovInfo 文件…"),
  eurlex_fetch: L("Read EUR-Lex document", "Reading EUR-Lex document…", "读取 EUR-Lex 文件", "正在读取 EUR-Lex 文件…"),
  ethiopia_law_search: L("Searched Ethiopian law", "Searching Ethiopian law…", "检索埃塞俄比亚法律", "正在检索埃塞俄比亚法律…"),
  ethiopia_law_fetch: L("Read Ethiopian law", "Reading Ethiopian law…", "读取埃塞俄比亚法律", "正在读取埃塞俄比亚法律…"),
  // PKULaw's names before the gateway renamed its tools (2026-11-05..09)
  pkulaw_law_search__search_article: L("PKULaw · law search (semantic)", "PKULaw · law search (semantic)…", "北大法宝 · 法律法规检索（语义）", "北大法宝 · 法律法规检索（语义）…"),
  pkulaw_law_search__get_article: L("PKULaw · read article", "PKULaw · read article…", "北大法宝 · 法律法规取条文", "北大法宝 · 法律法规取条文…"),
  pkulaw_fatiao__get_law_item_content: L("PKULaw · read article", "PKULaw · read article…", "北大法宝 · 法条精读", "北大法宝 · 法条精读…"),
  pkulaw_case_search__search_case: L("PKULaw · case search (semantic)", "PKULaw · case search (semantic)…", "北大法宝 · 司法案例检索（语义）", "北大法宝 · 司法案例检索（语义）…"),
  pkulaw_case_list__get_case_list: L("PKULaw · case search (keyword)", "PKULaw · case search (keyword)…", "北大法宝 · 司法案例检索（关键词）", "北大法宝 · 司法案例检索（关键词）…"),
  pkulaw_anhao__anhao_recognition: L("PKULaw · case numbers", "PKULaw · case numbers…", "北大法宝 · 案号识别", "北大法宝 · 案号识别…"),
  pkulaw_law_recognition__law_recognition: L("PKULaw · find citations", "PKULaw · find citations…", "北大法宝 · 法条识别", "北大法宝 · 法条识别…"),
  pkulaw_citation_validator__adjust_provisions: L("PKULaw · verify citations", "PKULaw · verify citations…", "北大法宝 · 引证核验", "北大法宝 · 引证核验…"),
  pkulaw_doc_link__get_linked_content: L("PKULaw · link citations", "PKULaw · link citations…", "北大法宝 · 文档关联", "北大法宝 · 文档关联…"),
};
for (const [name, entry] of Object.entries(RECORDED_ONLY_LABELS)) {
  if (!(name in TOOL_LABELS)) TOOL_LABELS[name] = entry;
}

export const SOURCE_TOOL_NAMES = new Set<string>([
  "WebSearch", "WebFetch",
  "web_search", "web_fetch", "web_search_call", "file_search_call",
  "web_search_tool_result", "web_fetch_tool_result", "retrieve_legal",
  "legal_search", "legal_fetch",
  "aviation_source_search", "drs_search", "drs_fetch",
  "easa_ad_search", "easa_ad_fetch", "easa_ear_index", "ccar_search", "ccar_fetch",
  "caac_local_search", "caac_local_fetch", "ecaa_fetch", "ecaa_index",
  "pkulaw_law_search__search_law_articles", "pkulaw_law_search__search_laws",
  "pkulaw_fatiao__get_law_article", "pkulaw_fatiao__get_law_articles_by_range",
  "pkulaw_case_search__search_cases", "pkulaw_case_list__search_cases_by_keyword",
  "pkulaw_doc_link__add_law_links", "pkulaw_nl_search__ai_pkulaw_search",
  // retired and renamed tools, for chats recorded before them
  ...Object.keys(RECORDED_ONLY_LABELS),
]);

export function isSourceRetrievalTool(name = ""): boolean {
  if (SOURCE_TOOL_NAMES.has(name)) return true;
  const bare = String(name).split("__", 1)[0];
  return SOURCE_TOOL_NAMES.has(bare);
}

export function displayToolName(name = "", status: "running" | "complete" = "complete"): string {
  const entry = TOOL_LABELS[name];
  if (entry) return status === "running" ? entry.running : entry.verb;
  return String(name || "tool")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
