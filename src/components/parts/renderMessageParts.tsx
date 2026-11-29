/**
 * Renders an assistant message's ordered `parts`: the activity chain (the
 * author's thinking and the text it wrote before each tool call, with the
 * calls each step made under it and any sub-agent as a step of its own), then
 * the answer — the text after the commentary; the citation audit and
 * artifacts pin below the answer.
 */

import { useEffect, useMemo, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { usePagePreview, itemKey, type PreviewItem } from "@/lib/pagePreview";
import { t } from "@/i18n";
import { MessageResponse as Response } from "@/components/ai-elements/message";
import { AuditBanner, AuditStep } from "@/components/parts/AuditCard";
import {
  ActivityChain,
  thoughtSections,
  toolName,
  type ChainStep,
  type ToolPart,
} from "@/components/parts/ActivityChain";
import { PageCard } from "@/components/parts/PageCard";
import { ProcedureCard } from "@/components/parts/ProcedureCard";
import {
  CompactionNote,
  PlanUsageNotice,
  RateLimitNotice,
  SessionNotice,
  TodoList,
} from "@/components/parts/ClaudeCodeParts";
import { WorkflowCard } from "@/components/parts/WorkflowCard";
import { SourcesList, splitSources, parseSourcesTable } from "@/components/parts/SourcesList";
import { rewriteSandboxHref, artifactOrigin } from "@/lib/artifacts";
import { commentaryFlags, type MessagePart } from "@/lib/foldChunks";
import type {
  ArtifactData,
  AuditData,
  CiteCheckData,
  CompactionData,
  PagePreviewData,
  PhaseData,
  PlanUsageData,
  SteerData,
  RateLimitData,
  SessionData,
  SpecialistTask,
  TodosData,
  WorkflowData,
} from "@/lib/dataParts";

type DataPart = Extract<MessagePart, { type: `data-${string}` }>;

/** Tools whose work is a sub-agent: each is a step of the chain, not a row.
 * `Agent` (`Task` on older CLIs) is Claude Code's sub-agent. */
const PROCEDURE_TOOLS = new Set(["create_deck", "run_procedure", "Agent", "Task"]);

export function RenderMessageParts({
  parts,
  isStreaming,
  chatId,
}: {
  parts: MessagePart[];
  isStreaming: boolean;
  chatId?: string | null;
}) {
  // Everything renders in stream order with STABLE keys so React never
  // remounts mid-stream. A sub-agent's rows render inside the tool part that
  // started it (matched by tool part id), not as parts of their own.
  const agentTasks = parts
    .filter((p) => p.type === "data-agentTask")
    .map((p) => (p as DataPart).data as SpecialistTask);
  const tasksByParent = new Map<string, SpecialistTask[]>();
  for (const t of agentTasks) {
    tasksByParent.set(t.parentCallId, [...(tasksByParent.get(t.parentCallId) ?? []), t]);
  }
  const workflows = new Map<string, WorkflowData>();
  for (const p of parts) {
    if (p.type === "data-workflow") {
      const wf = (p as DataPart).data as WorkflowData;
      workflows.set(wf.partId, wf);
    }
  }
  const auditPart = parts.find((p) => p.type === "data-audit") as DataPart | undefined;
  const citeCheckPart = parts.find((p) => p.type === "data-citeCheck") as DataPart | undefined;
  const artifactParts = parts.filter((p) => p.type === "data-artifact") as DataPart[];
  // Pages written mid-turn; once the turn registers the file, its artifact
  // card takes over.
  const registeredPages = new Set(
    artifactParts.map((p) => (p.data as ArtifactData).viewUrl).filter(Boolean),
  );
  const livePages = (parts.filter((p) => p.type === "data-pagePreview") as DataPart[])
    .map((p) => p.data as PagePreviewData)
    .filter((d) => d.viewUrl && !registeredPages.has(d.viewUrl));
  const phasePart = parts.find((p) => p.type === "data-phase") as DataPart | undefined;
  const phase = (phasePart?.data as PhaseData | null) ?? null;
  const usageData = (parts.find((p) => p.type === "data-usage") as DataPart | undefined)?.data as
    | { durationMs?: number }
    | undefined;
  const toolParts = parts.filter((p) => p.type.startsWith("tool-")) as ToolPart[];
  // Claude Code's own states (provider claude_code).
  const todos = (parts.find((p) => p.type === "data-todos") as DataPart | undefined)?.data as TodosData | undefined;
  const rateLimit = (parts.find((p) => p.type === "data-rateLimit") as DataPart | undefined)?.data as
    | RateLimitData
    | undefined;
  const planUsage = (parts.find((p) => p.type === "data-planUsage") as DataPart | undefined)?.data as
    | PlanUsageData
    | undefined;
  const session = (parts.find((p) => p.type === "data-session") as DataPart | undefined)?.data as
    | SessionData
    | undefined;
  const compactions = parts
    .filter((p) => p.type === "data-compaction")
    .map((p) => (p as DataPart).data as CompactionData);
  const commentary = commentaryFlags(parts);

  // The chain: each reasoning section opens a step, and the plain tool calls
  // that follow it hang under that step; a sub-agent call is a step itself.
  const steps: ChainStep[] = [];
  const body: ReactNode[] = [];
  let sourcesMd: string | null = null;
  let sourceRows: ReturnType<typeof parseSourcesTable> = null;
  const openStep = (): Extract<ChainStep, { kind: "thought" }> => {
    const last = steps.at(-1);
    if (last && last.kind === "thought") return last;
    const step: ChainStep = { key: `step-${steps.length}`, kind: "thought", body: "", tools: [] };
    steps.push(step);
    return step;
  };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === "data-steer") {
      // A message the user sent mid-turn, where the agent read it.
      steps.push({
        key: `steer-${i}`,
        kind: "thought",
        title: `↳ ${t.steerDelivered}`,
        body: ((p as DataPart).data as SteerData).text,
        tools: [],
      });
    } else if (p.type === "reasoning") {
      const text = (p as Extract<MessagePart, { type: "reasoning" }>).text;
      thoughtSections(text || "").forEach((sec, j) => {
        steps.push({ key: `rsn-${i}-${j}`, kind: "thought", title: sec.title, body: sec.body, tools: [] });
      });
    } else if (p.type.startsWith("tool-")) {
      const tp = p as ToolPart;
      const name = toolName(tp);
      const running = tp.state === "input-available";
      if (name === "run_workflow") {
        steps.push({
          key: tp.toolCallId,
          kind: "agent",
          running: running && isStreaming,
          node: (
            <WorkflowCard
              workflow={workflows.get(tp.toolCallId)}
              tasks={tasksByParent.get(tp.toolCallId) ?? []}
              running={running}
              streaming={isStreaming}
              errorText={tp.errorText}
            />
          ),
        });
      } else if (PROCEDURE_TOOLS.has(name)) {
        steps.push({
          key: tp.toolCallId,
          kind: "agent",
          running: running && isStreaming,
          node: <ProcedureCard part={tp} task={tasksByParent.get(tp.toolCallId)?.[0]} streaming={isStreaming} />,
        });
      } else {
        openStep().tools.push(tp);
      }
    } else if (p.type === "text") {
      const text = (p as Extract<MessagePart, { type: "text" }>).text;
      if (!text) continue;
      if (commentary[i]) {
        // Written before a tool call: commentary on the way to it, a step of
        // the chain with the calls that followed under it.
        steps.push({ key: `cmt-${i}`, kind: "thought", body: text, tools: [] });
        continue;
      }
      const { body: prose, sources } = splitSources(text);
      const rows = sources ? parseSourcesTable(sources) : null;
      if (rows) {
        sourcesMd = sources ?? null;
        sourceRows = rows;
      }
      // Answers cite inline with full links, so the body renders as-is; the
      // sources section renders after the files, as a list with status badges.
      const proseText = rewriteLinks(rows ? prose : text);
      body.push(
        <div key={`txt-${i}`} className="text-[15.5px] leading-[1.7]">
          <Response className="prose-cjk" animated isAnimating={isStreaming}>
            {proseText}
          </Response>
        </div>,
      );
    }
    // citeCheck/audit/artifact handled below as pinned slots.
  }

  // The audit is the chain's last step: what was checked, chip by chip.
  const audit = auditPart?.data as AuditData | undefined;
  const citeCheck = citeCheckPart?.data as CiteCheckData | null | undefined;
  if ((audit && !audit.skipped) || citeCheck) {
    steps.push({
      key: "audit",
      kind: "agent",
      running: Boolean(citeCheck && !audit && isStreaming),
      node: <AuditStep audit={audit} citeCheck={citeCheck} rows={sourceRows} />,
    });
  }
  // The answer has begun once prose follows the last tool call and no call
  // is running: a short preamble before a call stays part of the chain.
  const lastTool = parts.reduce((at, p, i) => (p.type.startsWith("tool-") ? i : at), -1);
  const answerChars = parts
    .slice(lastTool + 1)
    .filter((p) => p.type === "text")
    .reduce((n, p) => n + ((p as Extract<MessagePart, { type: "text" }>).text?.length ?? 0), 0);
  const toolRunning = toolParts.some((tp) => tp.state === "input-available");
  const answering = isStreaming && !toolRunning && answerChars > 40;

  const verifiedCount =
    audit && !audit.skipped
      ? audit.coverage?.confirmed ?? (sourceRows ?? []).filter((r) => r.status === "ok").length
      : undefined;

  return (
    <div className="flex flex-col gap-3">
      {/* The live status line sits at the chain's foot, where the work is, so
          the bubble is never blank before the answer begins. */}
      <ActivityChain
        steps={steps}
        streaming={isStreaming}
        status={isStreaming && phase ? <StatusLine phase={phase} /> : undefined}
        durationMs={usageData?.durationMs}
        toolCount={toolParts.length}
        taskCount={agentTasks.length}
        verifiedCount={verifiedCount}
        answering={answering}
      />

      {session ? <SessionNotice data={session} /> : null}
      {todos?.todos?.length ? <TodoList todos={todos.todos} streaming={isStreaming} /> : null}
      {compactions.map((c, i) => (
        <CompactionNote key={`compaction-${i}`} data={c} />
      ))}

      {body}

      {/* A verdict the reader must act on stays visible below the answer. */}
      <AuditBanner audit={audit} />

      {/* Generated artifacts; a web page previews beside the chat */}
      {artifactParts.length > 0 || livePages.length > 0 ? (
        <div className="not-prose flex flex-col gap-1.5">
          {livePages.map((d) => (
            <PageCard
              key={`page:${d.path}`}
              filename={d.filename}
              viewUrl={d.viewUrl}
              rev={d.rev}
              follow={isStreaming}
            />
          ))}
          {artifactParts.map((p) => {
            const a = p.data as ArtifactData;
            return <FileCard key={a.id} a={a} chatId={chatId ?? null} streaming={isStreaming} />;
          })}
        </div>
      ) : null}

      {sourcesMd ? <SourcesList markdown={sourcesMd} /> : null}

      {rateLimit ? <RateLimitNotice data={rateLimit} /> : null}
      {planUsage ? <PlanUsageNotice data={planUsage} /> : null}
    </div>
  );
}

const PHASE_LABEL: Record<PhaseData["phase"], string> = t.phase;

const PAGE_LIKE = new Set(["docx", "doc", "pdf", "md", "txt", "rtf", "odt"]);

const ICON_BY_EXT: Record<string, string> = {
  docx: "description", doc: "description", pdf: "picture_as_pdf", xlsx: "table_chart", xls: "table_chart",
  csv: "table_chart", pptx: "slideshow", ppt: "slideshow", html: "web", htm: "web", png: "image",
  jpg: "image", jpeg: "image", svg: "image", md: "article", txt: "article",
};

/** A deliverable: opens in the preview pane (the first time on its own, on a
 * wide screen, while the turn that wrote it is still running). */
function FileCard({ a, chatId, streaming }: { a: ArtifactData; chatId: string | null; streaming: boolean }) {
  const pane = usePagePreview();
  const { follow } = pane;
  const ext = (a.filename.split(".").pop() ?? "").toLowerCase();
  const download = rewriteSandboxHref(a.url);
  // The chat the file belongs to: its own URL says, else the viewed chat.
  const owner = (typeof a.url === "string" && a.url.match(/\/api\/chats\/([^/]+)\/artifacts\//)?.[1]) || chatId;
  const item: PreviewItem | null = useMemo(
    () =>
      owner
        ? { kind: "artifact", chatId: owner, artifactId: a.id, filename: a.filename, downloadUrl: download, viewUrl: a.viewUrl, rev: a.id }
        : null,
    [owner, a.id, a.filename, download, a.viewUrl],
  );
  useEffect(() => {
    if (streaming && item) follow(item);
  }, [streaming, item, follow]);
  const active = pane.open && item && itemKey(pane.item) === itemKey(item);
  return (
    <div
      className={`press group flex max-w-[460px] items-center gap-3 rounded-2xl border px-3 py-2.5 transition-colors ${
        active ? "border-primary/40 bg-primary-container/40" : "bg-background hover:bg-surface-low"
      }`}
    >
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => item && pane.show(item)} title={t.preview}>
        {PAGE_LIKE.has(ext) ? (
          <span className="flex h-14 w-11 shrink-0 flex-col gap-[3px] rounded-md border bg-white p-1.5" aria-hidden>
            <i className="block h-[3px] w-[70%] rounded-full bg-[#1a73e8]" />
            {[0, 1, 2, 3, 4].map((k) => (
              <i key={k} className="block h-[3px] rounded-full bg-[#dde3ea]" />
            ))}
          </span>
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface text-primary">
            <Icon name={ICON_BY_EXT[ext] ?? "draft"} />
          </span>
        )}
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{a.filename}</span>
          <span className="block text-xs text-muted-foreground">
            {ext.toUpperCase()} · {artifactOrigin(a.origin)}
          </span>
        </span>
      </button>
      <a
        href={download}
        download
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.08]"
        title={t.download}
        aria-label={t.download}
      >
        <Icon name="download" size={18} />
      </a>
    </div>
  );
}

function StatusLine({ phase }: { phase: PhaseData }) {
  const label = PHASE_LABEL[phase.phase] ?? phase.phase;
  return <>{phase.detail ? `${label} · ${phase.detail}` : `${label}…`}</>;
}

/** Rewrite sandbox:/raw artifact links inside markdown to /api/artifacts/… */
function rewriteLinks(text: string): string {
  return text.replace(/\]\((sandbox:[^)]+|[^)]*\/outputs\/chat_artifacts\/[^)]+)\)/g, (_m, href) => {
    return `](${rewriteSandboxHref(href)})`;
  });
}
