/**
 * A `create_deck` or `run_procedure` call, or Claude Code's `Agent` tool: the
 * sub-agent at work
 * inside one card. It reads "running" until the tool itself returns (the
 * export found, opened and linted), never earlier, and shows pages authored
 * against the target, the latest step, and every call the sub-agent made.
 */

import { Icon } from "@/components/ui/icon";
import { toolName, type ToolPart } from "@/components/parts/ActivityChain";
import { Lane } from "@/components/parts/WorkflowCard";
import { formatDuration } from "@/lib/utils";
import type { SpecialistTask } from "@/lib/dataParts";
import { t as tr } from "@/i18n";

function outputField(output: unknown, key: string): string | undefined {
  if (typeof output !== "string") return undefined;
  const m = output.match(new RegExp(`"${key}"\\s*:\\s*("([^"]*)"|\\d+)`));
  if (!m) return undefined;
  return m[2] ?? m[1];
}

export function ProcedureCard({
  part,
  task,
}: {
  part: ToolPart;
  task?: SpecialistTask;
  streaming: boolean;
}) {
  const name = toolName(part);
  const deck = name === "create_deck";
  const subagent = name === "Agent" || name === "Task";
  const input = (part.input ?? {}) as { title?: string; skill?: string; description?: string; subagent_type?: string };
  const running = part.state === "input-available";
  const status = outputField(part.output, "status");
  const failed = part.state === "output-error" || (status !== undefined && status !== "ok");
  const state = running ? "running" : failed ? "error" : "complete";
  const label = deck
    ? tr.buildingDeck
    : subagent
      ? tr.subAgentOf(input.subagent_type ?? task?.skillName ?? "general-purpose")
      : tr.procedureOf(input.skill ?? task?.skillName ?? "");
  const title = input.title || input.description || task?.title;

  const bits: string[] = [];
  if (task?.current) bits.push(task.total ? tr.pageOfTotal(task.current, task.total) : tr.pagesWritten(task.current));
  else if (running && task?.total) bits.push(tr.pageOfTotal(0, task.total));
  const slides = outputField(part.output, "slides");
  if (!running && slides) bits.push(tr.pagesN(Number(slides)));
  if (task?.toolCount) bits.push(tr.tools_n(task.toolCount));
  const dur = formatDuration(task?.elapsedMs);
  if (dur) bits.push(dur);
  if (!running && status && status !== "ok") bits.push(status);

  const pct = task?.total ? Math.min(100, Math.round(((task.current ?? 0) / task.total) * 100)) : undefined;
  const activity = running ? (task?.activity || "").trim() : "";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <Icon name={deck ? "slideshow" : subagent ? "smart_toy" : "draft"} size={18} className="text-primary" />
        <span className="truncate">{label}</span>
      </div>
      <Lane
        title={title || label}
        status={state}
        line={activity || undefined}
        percent={running ? pct : undefined}
        meta={bits.join(" · ")}
        error={part.errorText}
        tools={task?.tools ?? []}
        wide
      />
    </div>
  );
}
