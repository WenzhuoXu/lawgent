/**
 * The preview pane beside the chat (a sheet over it on a phone), with three
 * tabs: the file (any deliverable: a web page in a sandboxed frame, an image,
 * or a document as a selectable reading view and as rendered pages), the
 * latest answer's sources with their verification, and its activity.
 *
 * Selecting text in a reading view offers "Comment" and "Source for this?",
 * which put the passage into the composer as a quote.
 *
 * The page frame's sandbox matches the CSP the server sends
 * (`legal_helper/pages.py`): scripts run, in an opaque origin that cannot read
 * this site's API.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon } from "@/components/ui/icon";
import { AuditItemRows, SourceRows } from "@/components/parts/CitationRows";
import { splitSources, parseSourcesTable } from "@/components/parts/SourcesList";
import { StateIcon } from "@/components/parts/ActivityChain";
import { usePagePreview, type PaneTab, type PreviewItem } from "@/lib/pagePreview";
import { displayToolName } from "@/lib/toolLabels";
import { answerText, type MessagePart } from "@/lib/foldChunks";
import { cn, formatDuration } from "@/lib/utils";
import { t } from "@/i18n";
import type { AuditData, UsageData } from "@/lib/dataParts";

const SANDBOX =
  "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";

const iconBtn =
  "press flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground";

type Preview = {
  kind: string;
  filename: string;
  rev: string;
  text?: string;
  pages?: number;
  truncated?: boolean;
};

export function PreviewPane({ parts }: { parts: MessagePart[] }) {
  const pane = usePagePreview();
  const tabs: Array<{ id: PaneTab; label: string; icon: string }> = [
    { id: "file", label: t.pane.file, icon: "description" },
    { id: "sources", label: t.pane.sources, icon: "balance" },
    { id: "activity", label: t.pane.activity, icon: "timeline" },
  ];
  if (!pane.open) return null;

  return (
    <aside
      className={cn(
        "fixed inset-0 z-40 flex flex-col bg-surface-low lg:static lg:z-auto lg:h-dvh lg:min-h-0 lg:min-w-0 lg:border-l",
        "enter-spring",
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-2.5" role="tablist">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            role="tab"
            aria-selected={pane.tab === tb.id}
            onClick={() => pane.showTab(tb.id)}
            className={cn(
              "press flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors",
              pane.tab === tb.id
                ? "bg-secondary-container font-medium text-on-secondary-container"
                : "text-muted-foreground hover:bg-foreground/[0.06]",
            )}
          >
            <Icon name={tb.icon} size={18} />
            {tb.label}
          </button>
        ))}
        <span className="flex-1" />
        <button className={iconBtn} onClick={pane.close} title={t.close} aria-label={t.close}>
          <Icon name="close" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pane.tab === "file" ? (
          pane.item ? (
            <FileView item={pane.item} />
          ) : (
            <Empty>{t.pane.empty}</Empty>
          )
        ) : pane.tab === "sources" ? (
          <SourcesTab parts={parts} />
        ) : (
          <ActivityTab parts={parts} />
        )}
      </div>
    </aside>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-6 py-10 text-sm leading-relaxed text-muted-foreground">{children}</p>;
}

function FileView({ item }: { item: PreviewItem }) {
  if (item.kind !== "artifact") return <PageFrame url={item.url} filename={item.filename} rev={item.rev} downloadUrl={item.downloadUrl} />;
  if (item.viewUrl) return <PageFrame url={item.viewUrl} filename={item.filename} rev={item.rev ?? ""} downloadUrl={item.downloadUrl} />;
  return <DocumentView item={item} />;
}

function Toolbar({ filename, children }: { filename: string; children?: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-1 bg-surface-low/95 px-4 pb-2 backdrop-blur">
      <Icon name="description" size={18} className="text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{filename}</span>
      {children}
    </div>
  );
}

function PageFrame({ url, filename, rev, downloadUrl }: { url: string; filename: string; rev: string; downloadUrl?: string }) {
  const [reloads, setReloads] = useState(0);
  return (
    <div className="flex h-full flex-col">
      <Toolbar filename={filename}>
        <button className={iconBtn} onClick={() => setReloads((n) => n + 1)} title={t.reload} aria-label={t.reload}>
          <Icon name="refresh" />
        </button>
        <a className={iconBtn} href={url} target="_blank" rel="noopener noreferrer" title={t.openInTab} aria-label={t.openInTab}>
          <Icon name="open_in_new" />
        </a>
        {downloadUrl ? (
          <a className={iconBtn} href={downloadUrl} download title={t.download} aria-label={t.download}>
            <Icon name="download" />
          </a>
        ) : null}
      </Toolbar>
      {/* White behind the page: most pages assume it. */}
      <iframe
        key={`${url}#${rev}#${reloads}`}
        src={url}
        title={filename}
        sandbox={SANDBOX}
        className="mx-3 mb-3 min-h-0 flex-1 rounded-xl border-0 bg-white shadow-[var(--elevation-1)]"
      />
    </div>
  );
}

function DocumentView({ item }: { item: Extract<PreviewItem, { kind: "artifact" }> }) {
  const base = `/api/chats/${encodeURIComponent(item.chatId)}/artifacts/${encodeURIComponent(item.artifactId)}`;
  const [data, setData] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<"reading" | "pages" | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailed(false);
    fetch(`${base}/preview`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d: Preview) => !cancelled && setData(d))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [base, item.rev]);

  const hasText = Boolean(data?.text?.trim());
  const hasPages = (data?.pages ?? 0) > 0;
  const effective = mode ?? (data?.kind === "pptx" && hasPages ? "pages" : hasText ? "reading" : "pages");

  return (
    <div>
      <Toolbar filename={item.filename}>
        {hasText && hasPages ? (
          <div className="flex rounded-full bg-surface p-0.5">
            {(["reading", "pages"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs",
                  effective === m ? "bg-surface-bright font-medium shadow-[var(--elevation-1)]" : "text-muted-foreground",
                )}
              >
                {m === "reading" ? t.pane.reading : t.pane.pages}
              </button>
            ))}
          </div>
        ) : null}
        {item.downloadUrl ? (
          <a className={iconBtn} href={item.downloadUrl} download title={t.download} aria-label={t.download}>
            <Icon name="download" />
          </a>
        ) : null}
      </Toolbar>
      {failed ? (
        <Empty>{t.pane.failed}</Empty>
      ) : !data ? (
        <div className="flex items-center gap-2 px-6 py-10 text-sm text-muted-foreground">
          <Icon name="progress_activity" size={18} className="animate-spin text-primary" />
          {t.pane.loading}
        </div>
      ) : data.kind === "image" ? (
        <img src={item.downloadUrl} alt={item.filename} className="mx-auto max-w-[calc(100%-24px)] rounded-lg" />
      ) : effective === "pages" && hasPages ? (
        <div className="flex flex-col items-center gap-3 px-3 pb-6">
          {Array.from({ length: data.pages ?? 0 }, (_, i) => (
            <img
              key={`${data.rev}-${i}`}
              src={`${base}/preview/${i + 1}.png?r=${data.rev}`}
              loading="lazy"
              alt={`${item.filename} · ${i + 1}`}
              className="w-full max-w-[760px] rounded-sm bg-white shadow-[var(--elevation-1)]"
            />
          ))}
        </div>
      ) : hasText ? (
        <ReadingView text={data.text!} />
      ) : (
        <Empty>{t.pane.failed}</Empty>
      )}
    </div>
  );
}

/** The document as text on a page, with select-to-quote. */
function ReadingView({ text }: { text: string }) {
  const pane = usePagePreview();
  const ref = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<{ text: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.("[data-selpop]")) setSel(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  const onUp = () => {
    window.setTimeout(() => {
      const s = window.getSelection();
      const picked = s?.toString().trim() ?? "";
      if (!s || s.isCollapsed || picked.length < 4 || !ref.current?.contains(s.anchorNode)) return;
      const r = s.getRangeAt(0).getBoundingClientRect();
      const box = ref.current.getBoundingClientRect();
      setSel({ text: picked.slice(0, 600), x: Math.max(8, Math.min(r.left - box.left, box.width - 240)), y: r.top - box.top - 48 });
    }, 10);
  };

  const pick = (ask: boolean) => {
    if (!sel) return;
    pane.quote(sel.text, ask);
    window.getSelection()?.removeAllRanges();
    setSel(null);
    if (!window.matchMedia("(min-width: 1024px)").matches) pane.close();
  };

  return (
    <div className="px-3 pb-8">
      <div
        ref={ref}
        onMouseUp={onUp}
        onTouchEnd={onUp}
        className="relative mx-auto max-w-[760px] rounded-sm bg-white px-8 py-9 font-serif text-[14.5px] leading-[1.85] text-[#1f1f1f] shadow-[var(--elevation-1)] selection:bg-[#d3e3fd] sm:px-12 [&_h1]:mb-3 [&_h1]:text-center [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mb-1.5 [&_h2]:mt-4 [&_h2]:font-sans [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-sans [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-2 [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:font-sans [&_table]:text-xs [&_td]:border [&_td]:border-[#e1e3e1] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[#e1e3e1] [&_th]:bg-[#f0f4f9] [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc"
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        {sel ? (
          <div
            data-selpop
            className="enter-spring absolute z-20 flex gap-1 rounded-xl bg-foreground p-1 font-sans text-background shadow-[var(--elevation-2)]"
            style={{ left: sel.x, top: Math.max(0, sel.y) }}
          >
            <button className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium hover:bg-background/15" onClick={() => pick(false)}>
              <Icon name="comment" size={17} />
              {t.pane.comment}
            </button>
            <button className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium hover:bg-background/15" onClick={() => pick(true)}>
              <Icon name="balance" size={17} />
              {t.pane.askSource}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SourcesTab({ parts }: { parts: MessagePart[] }) {
  const audit = (parts.find((p) => p.type === "data-audit") as { data: AuditData } | undefined)?.data;
  const auditItems = audit?.items ?? [];
  const rows = useMemo(() => {
    const { sources } = splitSources(answerText(parts));
    return sources ? parseSourcesTable(sources) : null;
  }, [parts]);
  if (!auditItems.length && !rows?.length) return <Empty>{t.pane.noSources}</Empty>;
  return (
    <div className="flex flex-col gap-4 px-4 pb-6">
      {auditItems.length ? (
        <section>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t.reviewFlagged(auditItems.length)}</h3>
          <AuditItemRows items={auditItems} />
        </section>
      ) : null}
      {rows?.length ? (
        <section>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">{t.sourcesHeading}</h3>
          <SourceRows rows={rows} />
        </section>
      ) : null}
    </div>
  );
}

function ActivityTab({ parts }: { parts: MessagePart[] }) {
  const tools = parts.filter((p) => p.type.startsWith("tool-")) as Array<{
    type: string;
    state: string;
    toolCallId?: string;
  }>;
  const usage = (parts.find((p) => p.type === "data-usage") as { data: UsageData } | undefined)?.data;
  if (!tools.length) return <Empty>{t.pane.noActivity}</Empty>;
  return (
    <div className="px-4 pb-6">
      <div className="mb-2 flex gap-3 text-xs text-muted-foreground">
        <span>{t.toolCalls(tools.length)}</span>
        {usage?.durationMs != null ? <span>{formatDuration(usage.durationMs)}</span> : null}
        {usage?.model ? <span className="font-mono">{usage.model}</span> : null}
      </div>
      <ol className="flex flex-col">
        {tools.map((tp, i) => {
          const state = tp.state === "input-available" ? "running" : tp.state === "output-error" ? "error" : "complete";
          return (
            <li key={tp.toolCallId ?? i} className="flex items-center gap-2.5 border-b border-dashed py-2 text-[13px]">
              <span className="w-6 shrink-0 text-right font-mono text-[11px] text-muted-foreground">{i + 1}</span>
              <StateIcon state={state} />
              <span className="min-w-0 truncate">{displayToolName(tp.type.replace(/^tool-/, ""), state === "running" ? "running" : "complete")}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
