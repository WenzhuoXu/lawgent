/**
 * The citation audit, in two places:
 *
 * - `AuditStep`, a step of the chain: while it runs, the stage and count;
 *   once done, one chip per cited source in its verification state (from the
 *   answer's sources list), so the work log shows what was checked.
 * - `AuditBanner`, below the answer, only when the verdict needs the reader:
 *   citations to review, or DO NOT FILE. A failing verdict is never folded
 *   away with the chain.
 */

import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { AuditItemRows } from "@/components/parts/CitationRows";
import type { SourceRow } from "@/components/parts/SourcesList";
import type { AuditData, CiteCheckData } from "@/lib/dataParts";
import { t } from "@/i18n";

const CHIP: Record<SourceRow["status"], { cls: string; icon: string }> = {
  ok: { cls: "bg-[var(--ok-tint)] text-[var(--ok)]", icon: "verified" },
  none: { cls: "bg-secondary-container text-on-secondary-container", icon: "description" },
  warn: { cls: "bg-[var(--review-tint)] text-[var(--review)]", icon: "warning" },
  bad: { cls: "bg-[var(--dnf-tint)] text-[var(--dnf)]", icon: "cancel" },
};

function shortCite(r: SourceRow): string {
  const s = (r.claim || r.pinpoint || "").replace(/[《》]/g, "");
  return s.length > 34 ? `${s.slice(0, 33)}…` : s;
}

export function AuditStep({
  audit,
  citeCheck,
  rows,
}: {
  audit?: AuditData;
  citeCheck?: CiteCheckData | null;
  rows: SourceRow[] | null;
}) {
  if (audit?.skipped) return null;
  const running = Boolean(citeCheck && !audit);
  const total = citeCheck?.total ?? rows?.length ?? 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn("text-sm font-medium", running && "lh-shimmer")}>
        {total ? t.verifyingN(total) : t.verifyHead}
      </div>
      {running ? (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Icon name="progress_activity" size={16} className="animate-spin text-primary" />
          <span>{t.auditStep[citeCheck?.stage ?? ""] ?? citeCheck?.stage ?? t.auditRunning}</span>
          {citeCheck?.total ? (
            <span className="font-mono text-xs">
              {citeCheck.current ?? 0}/{citeCheck.total}
            </span>
          ) : null}
        </div>
      ) : rows?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {rows.map((r, i) => (
            <span
              key={i}
              className={cn("enter-spring inline-flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-[12.5px]", CHIP[r.status].cls)}
              style={{ animationDelay: `${i * 60}ms` }}
              title={[r.claim, r.pinpoint].filter(Boolean).join(" · ")}
            >
              <Icon name={CHIP[r.status].icon} fill size={16} />
              {shortCite(r)}
            </span>
          ))}
        </div>
      ) : audit?.coverageLine ? (
        <div className="text-[13px] text-muted-foreground">{audit.coverageLine}</div>
      ) : null}
    </div>
  );
}

/** Only when the reader must act: citations to review, or DO NOT FILE. */
export function AuditBanner({ audit }: { audit?: AuditData }) {
  if (!audit || audit.skipped || (audit.ok && !audit.doNotFile)) return null;
  const dnf = Boolean(audit.doNotFile);
  const items = audit.items ?? [];
  const cov = audit.coverage;
  const passLine =
    cov?.totalCites != null && cov.confirmed != null ? t.passedOf(cov.confirmed, cov.totalCites) : audit.coverageLine;
  const flagged = items.length || audit.warnings?.length;

  return (
    <div
      id="audit-flagged"
      className={cn(
        "not-prose my-2 flex flex-col gap-2 rounded-2xl px-4 py-3 text-sm",
        dnf ? "bg-[var(--dnf-tint)] text-[var(--dnf)]" : "bg-[var(--review-tint)] text-[var(--review)]",
      )}
    >
      <div className="flex items-center gap-2 font-medium">
        <Icon name={dnf ? "gpp_bad" : "warning"} fill size={20} />
        <span>{dnf ? t.doNotFile : t.needReview(String(flagged ?? t.several))}</span>
        {passLine ? <span className="font-normal opacity-80">· {passLine}</span> : null}
      </div>
      {dnf ? <div className="text-[13px] text-foreground/80">{audit.doNotFileReason || t.doNotFileBody}</div> : null}
      {items.length ? (
        <div className="text-foreground">
          <AuditItemRows items={items} />
        </div>
      ) : audit.warnings?.length ? (
        <ul className="flex flex-col gap-1 text-[12.5px] text-foreground/80">
          {audit.warnings.slice(0, 3).map((w, i) => (
            <li key={i}>· {w}</li>
          ))}
          {audit.warnings.length > 3 ? <li>+{audit.warnings.length - 3}</li> : null}
        </ul>
      ) : null}
      {audit.reportMarkdown ? <AuditReport markdown={audit.reportMarkdown} /> : null}
    </div>
  );
}

function AuditReport({ markdown }: { markdown: string }) {
  const rendered = useMemo(() => <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>, [markdown]);
  return (
    <details className="text-foreground">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:underline">{t.viewReport}</summary>
      <div className="prose-cjk mt-2 max-h-96 overflow-y-auto rounded-xl bg-background p-3 text-[12.5px] leading-relaxed">
        {rendered}
      </div>
    </details>
  );
}
