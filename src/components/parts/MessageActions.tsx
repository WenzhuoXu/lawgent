/**
 * Per-assistant-message action bar: copy, export DOCX/PDF (binds the server
 * export endpoint), regenerate, and a duration chip. Export on a DO-NOT-FILE
 * turn opens a watermark-gating confirm dialog. The two rating buttons feed
 * the daily practice-memory run: a 👎 asks what missed, because the note is
 * what the run learns from.
 */

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { formatDuration, modelName } from "@/lib/utils";

const iconBtn =
  "press flex size-[34px] items-center justify-center rounded-full hover:bg-foreground/[0.08] hover:text-foreground";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { client } from "@/api/client";
import { answerText, type MessagePart } from "@/lib/foldChunks";
import type { AuditData, UsageData } from "@/lib/dataParts";
import { t as tr } from "@/i18n";

export function MessageActions({
  chatId,
  messageId,
  parts,
  onRegenerate,
}: {
  chatId: string | null;
  messageId: string;
  parts: MessagePart[];
  onRegenerate?: () => void;
}) {
  const [confirmFmt, setConfirmFmt] = useState<"pdf" | "docx" | null>(null);
  const audit = (parts.find((p) => p.type === "data-audit") as { data: AuditData } | undefined)?.data;
  const doNotFile = !!audit?.doNotFile;
  const usage = (parts.find((p) => p.type === "data-usage") as { data: UsageData } | undefined)?.data;
  const durationLabel = formatDuration(usage?.durationMs);

  const text = answerText(parts);

  const [rated, setRated] = useState<"up" | "down" | null>(null);
  const [copied, setCopied] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const rate = (rating: "up" | "down", withNote = "") => {
    if (!chatId || !messageId) return;
    setRated(rating);
    client.messageFeedback(chatId, messageId, rating, withNote).catch(() => setRated(null));
  };

  // Watermark copy MUST match the confirm dialog's promise so what the user
  // approves is exactly what the exported file carries.
  const WATERMARK = tr.watermark;

  const doExport = async (fmt: "pdf" | "docx") => {
    if (!chatId || !messageId) return;
    await client
      .exportMessage(chatId, messageId, fmt, doNotFile ? WATERMARK : undefined)
      .catch(() => null);
  };

  const requestExport = (fmt: "pdf" | "docx") => {
    if (doNotFile) setConfirmFmt(fmt);
    else doExport(fmt);
  };

  return (
    <div className="mt-1 flex items-center gap-0.5 text-muted-foreground">
      <button
        className={iconBtn}
        onClick={() => {
          navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {});
          window.setTimeout(() => setCopied(false), 1500);
        }}
        title={copied ? tr.copied : tr.copy}
        aria-label={tr.copy}
      >
        <Icon name={copied ? "check" : "content_copy"} size={18} />
      </button>
      <button
        className={`${iconBtn} ${rated === "up" ? "text-primary" : ""}`}
        title={tr.good}
        aria-label={tr.good}
        onClick={() => rate("up")}
      >
        <Icon name="thumb_up" fill={rated === "up"} size={18} />
      </button>
      <button
        className={`${iconBtn} ${rated === "down" ? "text-primary" : ""}`}
        title={tr.bad}
        aria-label={tr.bad}
        onClick={() => setNoteOpen(true)}
      >
        <Icon name="thumb_down" fill={rated === "down"} size={18} />
      </button>
      {onRegenerate ? (
        <button className={iconBtn} onClick={onRegenerate} title={tr.regenerate} aria-label={tr.regenerate}>
          <Icon name="refresh" size={18} />
        </button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={iconBtn} title={tr.export} aria-label={tr.export}>
            <Icon name="download" size={18} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="rounded-2xl border-0 bg-surface-bright p-1.5 shadow-[var(--elevation-2)]">
          <DropdownMenuItem className="rounded-[10px] px-3 py-2" onClick={() => requestExport("docx")}>
            <Icon name="description" size={18} /> {tr.exportDocx}
          </DropdownMenuItem>
          <DropdownMenuItem className="rounded-[10px] px-3 py-2" onClick={() => requestExport("pdf")}>
            <Icon name="picture_as_pdf" size={18} /> {tr.exportPdf}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {usage?.model || durationLabel ? (
        <span className="ml-2 text-xs text-muted-foreground/80" title={tr.duration}>
          {[modelName(usage?.model), durationLabel].filter(Boolean).join(" · ")}
        </span>
      ) : null}

      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr.badTitle}</DialogTitle>
            <DialogDescription>
              {tr.badHint}
            </DialogDescription>
          </DialogHeader>
          <textarea
            className="min-h-20 w-full rounded-md border bg-background p-2 text-sm"
            value={note}
            autoFocus
            onChange={(e) => setNote(e.target.value)}
          />
          <DialogFooter>
            <button className="rounded-md bg-accent px-3 py-1.5 text-sm" onClick={() => setNoteOpen(false)}>
              {tr.cancel}
            </button>
            <button
              className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground"
              onClick={() => {
                rate("down", note.trim());
                setNoteOpen(false);
                setNote("");
              }}
            >
              {tr.submit}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmFmt != null} onOpenChange={(o) => !o && setConfirmFmt(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>⛔ {tr.unverifiedTitle}</DialogTitle>
            <DialogDescription>
              {tr.unverifiedBody}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              className="rounded-md border border-dnf px-3 py-1.5 text-sm text-[var(--dnf)]"
              onClick={() => {
                if (confirmFmt) doExport(confirmFmt);
                setConfirmFmt(null);
              }}
            >
              {tr.exportAnyway}
            </button>
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-sm"
              onClick={() => setConfirmFmt(null)}
            >
              {tr.cancel}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
