/**
 * A turn's activity as one chain of thought: each reasoning step is a node of
 * the chain, the tool calls it led to hang under it as one-line rows, and a
 * call that runs a sub-agent (a workflow, a deck, a procedure) is a node of
 * its own with its progress inside. Thinking is the spine; tools are detail.
 *
 * While the turn runs the chain is open, its header reads "Working · 0:42"
 * and its foot names the step in progress; once done it folds behind a
 * one-line receipt ("Worked for 1m 52s · 18 tool calls · 3 citations verified").
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ToolInput, ToolOutput } from "@/components/ai-elements/tool";
import { Icon } from "@/components/ui/icon";
import { displayToolName } from "@/lib/toolLabels";
import { cn, formatDuration } from "@/lib/utils";
import type { MessagePart } from "@/lib/foldChunks";
import { t as tr } from "@/i18n";

export type ToolPart = Extract<MessagePart, { type: `tool-${string}` }>;

export type ChainStep =
  | { key: string; kind: "thought"; title?: string; body: string; tools: ToolPart[] }
  | { key: string; kind: "agent"; node: ReactNode; running: boolean };

export function toolName(p: ToolPart): string {
  return p.type.replace(/^tool-/, "");
}

const HEADING = /^\s*\*\*(.+?)\*\*\s*$/;

/** A reasoning segment's sections. OpenAI summaries open each with a bold
 * heading line; a segment without one is a single untitled section. */
export function thoughtSections(text: string): { title?: string; body: string }[] {
  const out: { title?: string; body: string }[] = [];
  let title: string | undefined;
  let body: string[] = [];
  const flush = () => {
    const joined = body.join("\n").trim();
    if (title || joined) out.push({ title, body: joined });
  };
  for (const line of text.split("\n")) {
    const m = line.match(HEADING);
    if (m) {
      flush();
      title = m[1].trim();
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  return out;
}

/** A short argument summary for a tool row. */
export function argDetail(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const a = input as Record<string, unknown>;
  // `file_path`, `pattern`, `command`, `skill` and `description` are Claude
  // Code's own tools' arguments (Read/Write/Edit, Glob/Grep, Bash, Skill).
  for (const key of [
    "query", "q", "keyword", "title", "name", "url", "path", "file_path", "pattern",
    "skill", "description", "command", "section", "article", "source",
  ]) {
    const v = a[key];
    if (typeof v === "string" && v.trim()) {
      const s = v.trim();
      return key === "path" || key === "file_path" ? s.split("/").pop() : s.slice(0, 120);
    }
  }
  return undefined;
}

export function StateIcon({ state, className }: { state: "running" | "complete" | "error"; className?: string }) {
  if (state === "running")
    return <Icon name="progress_activity" size={16} className={cn("animate-spin text-primary", className)} />;
  if (state === "error") return <Icon name="cancel" fill size={16} className={cn("text-[var(--dnf)]", className)} />;
  return <Icon name="check_circle" fill size={16} className={cn("text-[var(--ok)]", className)} />;
}

function partState(p: ToolPart): "running" | "complete" | "error" {
  if (p.state === "input-available") return "running";
  if (p.state === "output-error") return "error";
  return "complete";
}

function hasKeys(v: unknown): boolean {
  return Boolean(v && typeof v === "object" && Object.keys(v as object).length);
}

function ToolRow({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const name = toolName(part);
  const state = partState(part);
  const detail = argDetail(part.input);
  const canOpen = hasKeys(part.input) || Boolean(part.output) || Boolean(part.errorText);
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => canOpen && setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "group flex min-w-0 items-center gap-2 rounded-lg py-[3px] pl-1 pr-2 text-left text-[13px] text-muted-foreground",
          canOpen ? "hover:bg-surface-low" : "cursor-default",
        )}
      >
        <StateIcon state={state} />
        <span className="shrink-0 whitespace-nowrap">
          {displayToolName(name, state === "running" ? "running" : "complete")}
        </span>
        {detail ? (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground/80">{detail}</span>
        ) : (
          <span className="flex-1" />
        )}
        {canOpen ? (
          <Icon
            name="chevron_right"
            size={16}
            className={cn("opacity-0 transition-transform group-hover:opacity-100", open && "rotate-90 opacity-100")}
          />
        ) : null}
      </button>
      {open ? (
        <div className="mb-1.5 ml-6 mt-1 space-y-2 text-[12px]">
          {hasKeys(part.input) ? <ToolInput input={part.input} /> : null}
          {part.output || part.errorText ? (
            <ToolOutput output={part.output as ReactNode} errorText={part.errorText} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A step's headline and the rest. Every step gets one: its own title (OpenAI
 * summaries open with a bold heading), else its first sentence, else the
 * opening words clipped. The thought itself stays readable below it. */
function headline(title: string | undefined, body: string): { title?: string; body: string } {
  if (title) return { title, body };
  const plain = body.replace(/\*\*(.+?)\*\*/g, "$1").trim();
  const m = plain.match(/^(.{4,80}?[。！？；.!?;:：])(\s|$)/s) ?? plain.match(/^([^\n]{4,80})\n/);
  if (!m) {
    // No short first sentence: a clipped headline, the whole thought below it.
    if (plain.length <= 80) return { title: plain, body: "" };
    const clause = plain.match(/^(.{4,60}?)[，,；;：:（(]/s)?.[1].trim();
    if (clause) return { title: clause, body: plain };
    // Clip at a word boundary (Latin) or anywhere (CJK), never mid-word.
    const head = plain.slice(0, 50);
    const cut = /[A-Za-z]$/.test(head) && head.includes(" ") ? head.slice(0, head.lastIndexOf(" ")) : head;
    return { title: `${cut.replace(/[，,、\s]+$/, "")}…`, body: plain };
  }
  const first = m[1].replace(/[。.;；:：]$/, "").trim();
  return { title: first, body: plain.slice(m[0].length).trim() };
}

function ThoughtBody({ text, active }: { text: string; active: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const plain = text.replace(/\*\*(.+?)\*\*/g, "$1");
  const long = plain.length > 220;
  const clamp = !active && !expanded && long;
  return (
    <p
      onClick={() => long && !active && setExpanded((v) => !v)}
      className={cn(
        "whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted-foreground",
        clamp && "line-clamp-3",
        long && !active && "cursor-pointer",
      )}
    >
      {plain}
    </p>
  );
}

/** Elapsed time while the turn runs, from when this answer first rendered. */
function useElapsed(running: boolean): { clock: string; ms: number } {
  const start = useRef(Date.now());
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const ms = Date.now() - start.current;
  const s = Math.floor(ms / 1000);
  return { clock: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, ms };
}

export function ActivityChain({
  steps,
  streaming,
  status,
  durationMs,
  toolCount,
  taskCount,
  verifiedCount,
  answering,
}: {
  steps: ChainStep[];
  streaming: boolean;
  /** the step in progress, shown at the chain's foot while it runs */
  status?: ReactNode;
  durationMs?: number;
  toolCount: number;
  taskCount: number;
  /** citations the audit verified, for the receipt */
  verifiedCount?: number;
  /** the answer has begun: the thinking is over, so the chain folds now */
  answering?: boolean;
}) {
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (streaming && !answering);
  const elapsed = useElapsed(streaming);
  if (!steps.length && !status) return null;

  const bits: string[] = [];
  const dur = formatDuration(durationMs);
  const working = streaming && !answering;
  if (working) bits.push(`${tr.workingNow} · ${elapsed.clock}`);
  else if (streaming) bits.push(tr.thoughtFor(formatDuration(elapsed.ms)));
  else bits.push(dur ? tr.thoughtFor(dur) : tr.thought);
  if (!streaming) {
    if (toolCount > 0) bits.push(tr.toolCalls(toolCount));
    if (taskCount > 0) bits.push(tr.subAgents(taskCount));
    if (verifiedCount) bits.push(tr.verifiedN(verifiedCount));
  }
  const label = bits.join(" · ");

  return (
    <div className="not-prose flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className="group -ml-1 flex min-h-[30px] items-center gap-1.5 self-start rounded-full py-0.5 pl-1 pr-2.5 text-left text-sm text-muted-foreground hover:bg-surface"
      >
        <span className={cn("truncate", working && "lh-shimmer")}>{label}</span>
        <Icon
          name="chevron_right"
          size={18}
          className={cn("transition-transform duration-[var(--spring-fast-d)] ease-[var(--spring-fast)]", expanded && "rotate-90")}
        />
      </button>
      {/* Folding: height and fade together on Material's emphasized curve (no
          overshoot, which reads as a jolt when the content collapses). */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none",
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div
          className={cn(
            "min-h-0 overflow-hidden transition-transform duration-500 ease-[cubic-bezier(0.2,0,0,1)]",
            !expanded && "-translate-y-1",
          )}
        >
          <ol className="ml-1.5 flex flex-col gap-0.5 border-l-2 border-border pb-1 pl-4">
            {steps.length ? null : streaming ? (
              <li className="py-1.5">
                <div className="lh-shimmer-strong text-sm font-medium">{tr.thinking}</div>
              </li>
            ) : null}
            {steps.map((step, i) => {
              const active = streaming && i === steps.length - 1;
              if (step.kind === "agent") {
                return (
                  <li key={step.key} className="enter-spring py-1.5">
                    {step.node}
                  </li>
                );
              }
              // A step reads as the prototype's: a bold headline (the summary's
              // own heading, else its first sentence) over a grey explanation.
              // The step in progress is the one whose headline shimmers.
              const { title, body } = headline(step.title, step.body);
              return (
                <li key={step.key} className="enter-spring flex flex-col gap-0.5 py-1.5">
                  {title ? (
                    <div className={cn("text-sm font-medium text-foreground", active && "lh-shimmer-strong")}>{title}</div>
                  ) : null}
                  {body ? <ThoughtBody text={body} active={active} /> : null}
                  {step.tools.length ? (
                    <div className={cn("flex flex-col", (title || body) && "mt-0.5")}>
                      {step.tools.map((tp) => (
                        <ToolRow key={tp.toolCallId} part={tp} />
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}
