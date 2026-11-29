/**
 * One `run_workflow` call: the specialists the author started, side by side
 * as lanes. Each lane names its task, shows what it is doing now and how far
 * it has got, and becomes a one-line receipt once done; a click opens its
 * tool calls. Status is never colour alone: every state has its own icon.
 */

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { StateIcon } from "@/components/parts/ActivityChain";
import { displayToolName } from "@/lib/toolLabels";
import { cn, formatDuration } from "@/lib/utils";
import type { SpecialistTask, SubTool, WorkflowData } from "@/lib/dataParts";
import { t as tr } from "@/i18n";

type LaneStatus = "pending" | "running" | "complete" | "error";

function LaneIcon({ status }: { status: LaneStatus }) {
  if (status === "pending") return <Icon name="radio_button_unchecked" size={16} className="text-muted-foreground/60" />;
  return <StateIcon state={status} />;
}

export type LaneProps = {
  title: string;
  status: LaneStatus;
  /** the latest action while running; a receipt once done */
  line?: string;
  /** 0–100 when the work has a known size (a deck's pages); else indeterminate */
  percent?: number;
  meta?: string;
  error?: string;
  tools?: SubTool[];
  detail?: string;
  wide?: boolean;
};

/** A sub-agent's lane (a workflow specialist, a deck, a procedure). */
export function Lane({ title, status, line, percent, meta, error, tools = [], detail, wide }: LaneProps) {
  const [open, setOpen] = useState(false);
  const running = status === "running" || status === "pending";
  const canOpen = tools.length > 0 || Boolean(detail);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5 rounded-2xl border bg-surface-low px-3 py-2.5", wide && "sm:col-span-2")}>
      <button
        type="button"
        onClick={() => canOpen && setOpen((v) => !v)}
        aria-expanded={open}
        className={cn("group flex min-w-0 items-center gap-2 text-left", !canOpen && "cursor-default")}
      >
        <LaneIcon status={status} />
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{title}</span>
        {canOpen ? (
          <Icon
            name="chevron_right"
            size={16}
            className={cn("text-muted-foreground opacity-0 transition-transform group-hover:opacity-100", open && "rotate-90 opacity-100")}
          />
        ) : null}
      </button>
      {line ? <div className={cn("truncate text-[12.5px] text-muted-foreground", running && "lh-shimmer")}>{line}</div> : null}
      <div className="relative h-[3px] overflow-hidden rounded-full bg-surface-highest">
        {running && percent == null ? (
          <span className="lh-indeterminate absolute inset-y-0 w-1/3 rounded-full bg-primary" />
        ) : (
          <span
            className={cn(
              "absolute inset-y-0 left-0 rounded-full transition-[width] duration-[var(--spring-d)] ease-[var(--spring)]",
              status === "error" ? "bg-[var(--dnf)]" : "bg-primary",
            )}
            style={{ width: `${running ? Math.max(4, percent ?? 0) : 100}%` }}
          />
        )}
      </div>
      {meta ? <div className="font-mono text-[11.5px] text-muted-foreground/80">{meta}</div> : null}
      {error ? <div className="truncate text-[12px] text-[var(--dnf)]">{error.slice(0, 300)}</div> : null}
      {open ? (
        <div className="flex flex-col gap-0.5 border-t pt-1.5">
          {detail ? <p className="whitespace-pre-wrap pb-1 text-[12px] text-muted-foreground">{detail}</p> : null}
          {tools.map((tool, i) => {
            const s: LaneStatus = tool.status === "running" ? "running" : tool.status === "error" ? "error" : "complete";
            return (
              <div key={i} className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                <LaneIcon status={s} />
                <span className="shrink-0">{displayToolName(tool.name, s === "running" ? "running" : "complete")}</span>
                {tool.detail ? <span className="truncate font-mono text-muted-foreground/80">{tool.detail}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function taskMeta(task: SpecialistTask): string {
  const bits: string[] = [];
  if (task.toolCount) bits.push(tr.tools_n(task.toolCount));
  const dur = formatDuration(task.durationMs ?? task.elapsedMs);
  if (dur) bits.push(dur);
  if (task.outcome === "reused") bits.push(tr.reused);
  else if (task.outcome && task.outcome !== "completed" && task.status !== "running") bits.push(task.outcome);
  return bits.join(" · ");
}

export function WorkflowCard({
  workflow,
  tasks,
  running,
  errorText,
}: {
  workflow?: WorkflowData;
  tasks: SpecialistTask[];
  /** the tool call has not returned yet */
  running: boolean;
  streaming: boolean;
  errorText?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-sm font-medium">{tasks.length ? tr.specialistsN(tasks.length) : tr.multiAgent}</div>
      {workflow?.objective ? <p className="line-clamp-2 text-[13.5px] text-muted-foreground">{workflow.objective}</p> : null}
      {tasks.length ? (
        <div className="grid grid-cols-1 gap-2 pt-0.5 sm:grid-cols-2">
          {tasks.map((task, i) => (
            <Lane
              key={task.id}
              title={task.title || task.skillName || tr.subAgentN(i + 1)}
              status={task.status}
              line={
                task.status === "running"
                  ? task.activity || task.tail?.split("\n").filter(Boolean).at(-1)
                  : task.status === "complete"
                    ? task.skillName
                    : undefined
              }
              meta={taskMeta(task)}
              error={task.status === "error" ? task.error : undefined}
              tools={task.tools}
              detail={task.detail}
              wide={tasks.length % 2 === 1 && i === tasks.length - 1}
            />
          ))}
        </div>
      ) : running ? (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Icon name="progress_activity" size={16} className="animate-spin text-primary" />
          <span className="lh-shimmer">{tr.dispatching}</span>
        </div>
      ) : null}
      {errorText ? <div className="text-[12px] text-[var(--dnf)]">{errorText.slice(0, 400)}</div> : null}
    </div>
  );
}
