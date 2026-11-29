/**
 * What a turn served by Claude Code (provider `claude_code`) shows beyond the
 * shared chain: its plan (TodoWrite), its own context compaction, the
 * subscription's limits when one nears or hits its cap (`PlanLimitBars` is
 * also the usage panel's view of the plan), and a notice
 * when the session was not what it should be (billed to an API key, a legal
 * tool server that failed to connect).
 */

import { useState } from "react";
import { Archive, CheckCircle2, ChevronRight, Circle, CircleDot, Gauge, ListTodo, TriangleAlert } from "lucide-react";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { cn } from "@/lib/utils";
import type { CompactionData, PlanUsageData, RateLimitData, SessionData, TodoItem } from "@/lib/dataParts";
import { t as tr } from "@/i18n";

function TodoIcon({ status }: { status: string }) {
  if (status === "completed") return <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[var(--ok)]" />;
  if (status === "in_progress") return <CircleDot className="mt-0.5 size-3.5 shrink-0 text-primary" />;
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-content-faint" />;
}

/** The plan Claude Code keeps with TodoWrite: open while the turn runs, folded
 * to a one-line receipt once every step is done. */
export function TodoList({ todos, streaming }: { todos: TodoItem[]; streaming: boolean }) {
  const done = todos.filter((t) => t.status === "completed").length;
  const finished = done === todos.length;
  const [open, setOpen] = useState(false);
  if (!todos.length) return null;
  const expanded = open || (streaming && !finished);
  return (
    <div className="w-full rounded-xl border bg-tool-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px]"
      >
        <ListTodo className="size-4 shrink-0 text-primary" />
        <span className="font-medium text-foreground">{tr.plan}</span>
        <span className="text-[12px] text-content-faint">
          {done}/{todos.length}
        </span>
        <ChevronRight className={cn("ml-auto size-3.5 text-content-faint transition-transform", expanded && "rotate-90")} />
      </button>
      {expanded ? (
        <ol className="flex flex-col gap-1 border-t px-3 py-2">
          {todos.map((t, i) => {
            const active = t.status === "in_progress";
            const label = active && t.activeForm ? t.activeForm : t.content;
            return (
              <li key={i} className="flex min-w-0 items-start gap-1.5 text-[12.5px] leading-5">
                <TodoIcon status={t.status} />
                {active && streaming ? (
                  <Shimmer as="span" className="text-[12.5px]">{label}</Shimmer>
                ) : (
                  <span
                    className={cn(
                      "min-w-0",
                      t.status === "completed" ? "text-content-faint line-through" : "text-content-secondary",
                    )}
                  >
                    {label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

function fmtTokens(n?: number): string | undefined {
  if (!n) return undefined;
  return n >= 1000 ? `${Math.round(n / 1000)}K tokens` : `${n} tokens`;
}

/** Claude Code summarised the conversation to keep going. */
export function CompactionNote({ data }: { data: CompactionData }) {
  if (data.reason !== "claude_code_auto_compact") return null;
  const size = fmtTokens(data.preTokens);
  return (
    <div className="flex items-center gap-1.5 text-[12px] text-content-faint">
      <Archive className="size-3.5 shrink-0" />
      <span>
        {tr.contextCompacted}{size ? ` · ${size}` : ""}
        {data.trigger === "manual" ? " · manual" : ""}
      </span>
    </div>
  );
}

const WINDOW_LABEL: Record<string, string> = tr.limitKind;

function resetTime(unix?: number | null): string | undefined {
  if (!unix) return undefined;
  const d = new Date(unix * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The subscription's usage window — shown only when it nears or hits the limit. */
export function RateLimitNotice({ data }: { data: RateLimitData }) {
  if (!data || data.status === "allowed") return null;
  const rejected = data.status === "rejected";
  const window = WINDOW_LABEL[data.rateLimitType ?? ""] ?? data.rateLimitType ?? "";
  const pct = typeof data.utilization === "number" ? `${Math.round(data.utilization * 100)}%` : undefined;
  const resets = resetTime(data.resetsAt);
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px]",
        rejected ? "border-[var(--dnf)] text-[var(--dnf)]" : "text-content-secondary",
      )}
    >
      <Gauge className="size-4 shrink-0" />
      <span>
        {rejected ? tr.limitReached : tr.limitNear}
        {window ? ` · ${window}` : ""}
        {pct ? ` · ${pct}` : ""}
        {resets ? ` · ${tr.resets(resets)}` : ""}
      </span>
    </div>
  );
}

/** Says so when the session was not what it should be; silent otherwise. */
export function SessionNotice({ data }: { data: SessionData }) {
  const problems: string[] = [];
  if (data.auth && data.auth !== "subscription") {
    problems.push(tr.billedToApi(data.auth));
  }
  for (const s of data.mcpServers ?? []) {
    if (s.status !== "connected") problems.push(tr.serverDown(s.name, s.status));
  }
  if (!problems.length) return null;
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-[var(--dnf)] px-3 py-2 text-[12.5px] text-[var(--dnf)]">
      {problems.map((p) => (
        <div key={p} className="flex items-center gap-2">
          <TriangleAlert className="size-4 shrink-0" />
          <span>{p}</span>
        </div>
      ))}
    </div>
  );
}

/** A plan limit window, whatever the CLI calls it. */
const LIMIT_LABEL: Record<string, string> = tr.limitKind;

export type PlanLimitRow = PlanUsageData["limits"][number];

/** A scoped row (`weekly_scoped`) names its model: a cap on one model only. */
function limitLabel(l: PlanLimitRow): string {
  const label = LIMIT_LABEL[l.kind] ?? LIMIT_LABEL[l.group ?? ""];
  const model = l.scopeModel;
  if (!label) return `${l.kind.replaceAll("_", " ")}${model ? ` · ${model}` : ""}`;
  return model ? tr.limitOnly(label, model) : label;
}

/** Whether the row limits the helper's own models. Rows logged before
 * `applies` existed: a model-scoped one is not assumed to. */
function appliesHere(l: PlanLimitRow): boolean {
  return l.applies ?? !l.scopeModel;
}

function resetsLabel(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function needsAttention(l: PlanLimitRow): boolean {
  return (l.severity && l.severity !== "normal") || (typeof l.percent === "number" && l.percent >= 90) || false;
}

/** The plan's limit windows as bars: percent used and when each resets.
 * Every row the server sent, in its order; a cap on a model the helper does
 * not run is greyed and says so. */
export function PlanLimitBars({ limits }: { limits: PlanLimitRow[] }) {
  if (!limits.length) return <div className="text-[12px] text-content-faint">{tr.noLimits}</div>;
  return (
    <div className="flex flex-col gap-2">
      {limits.map((l, i) => {
        const pct = typeof l.percent === "number" ? Math.max(0, Math.min(100, Math.round(l.percent))) : undefined;
        const here = appliesHere(l);
        const hot = here && needsAttention(l);
        const resets = resetsLabel(l.resetsAt);
        return (
          <div key={`${l.kind}-${i}`} className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2 text-[12px]">
              <span className={here ? "text-foreground" : "text-content-faint"}>{limitLabel(l)}</span>
              <span
                className={cn(
                  "tabular-nums",
                  hot ? "text-[var(--dnf)]" : here ? "text-content-secondary" : "text-content-faint",
                )}
              >
                {pct !== undefined ? `${pct}%` : "—"}
              </span>
              {resets ? <span className="ml-auto text-[11px] text-content-faint">{tr.resets(resets)}</span> : null}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  hot ? "bg-[var(--dnf)]" : here ? "bg-primary" : "bg-muted-foreground/30",
                )}
                style={{ width: `${pct ?? 0}%` }}
              />
            </div>
            {!here ? (
              <div className="text-[11px] text-content-faint">
                {tr.notOurModel(l.scopeModel ?? "")}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** In the chat, the plan's limits only when one that limits the helper's own
 * models needs attention. */
export function PlanUsageNotice({ data }: { data: PlanUsageData }) {
  const hot = (data.limits ?? []).filter((l) => appliesHere(l) && needsAttention(l));
  if (!hot.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border px-3 py-2">
      <div className="flex items-center gap-2 text-[12.5px] text-content-secondary">
        <Gauge className="size-4 shrink-0" />
        <span>{tr.planLimits}</span>
      </div>
      <PlanLimitBars limits={hot} />
    </div>
  );
}
