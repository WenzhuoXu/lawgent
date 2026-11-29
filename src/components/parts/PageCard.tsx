/**
 * A published web page among an answer's files: opens in the preview pane,
 * in a browser tab, or downloads. While the turn streams it follows the file
 * (see `lib/pagePreview`), so the pane shows each rewrite.
 */

import { useEffect } from "react";
import { AppWindow, Download, ExternalLink, Eye } from "lucide-react";
import { usePagePreview } from "@/lib/pagePreview";
import { t as tr } from "@/i18n";

export function PageCard({
  filename,
  viewUrl,
  rev,
  downloadUrl,
  follow,
}: {
  filename: string;
  viewUrl: string;
  rev: string;
  downloadUrl?: string;
  follow: boolean;
}) {
  const preview = usePagePreview();
  const { follow: followPage } = preview;

  useEffect(() => {
    if (follow) followPage({ url: viewUrl, filename, rev, downloadUrl });
  }, [follow, followPage, viewUrl, filename, rev, downloadUrl]);

  const active = preview.open && preview.page?.url === viewUrl;
  const openHere = () => preview.show({ url: viewUrl, filename, rev, downloadUrl });

  return (
    <div
      className={`flex min-w-0 items-center gap-2 rounded-2xl border px-3 py-2.5 text-sm ${
        active ? "border-primary/40 bg-primary-container/40" : "bg-background"
      }`}
    >
      <AppWindow className="size-4 shrink-0 text-primary" />
      <button
        type="button"
        onClick={openHere}
        className="min-w-0 truncate text-left font-medium hover:underline"
        title={tr.preview}
      >
        {filename}
      </button>
      <span className="shrink-0 rounded-full border px-2 text-xs text-muted-foreground">{tr.pane.page}</span>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={openHere}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary hover:bg-accent"
        >
          <Eye className="size-3.5" />
          {tr.preview}
        </button>
        <a
          href={viewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={tr.openInTab}
          aria-label={tr.openInTab}
        >
          <ExternalLink className="size-3.5" />
        </a>
        {downloadUrl ? (
          <a
            href={downloadUrl}
            download
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={tr.download}
            aria-label={tr.download}
          >
            <Download className="size-3.5" />
          </a>
        ) : null}
      </div>
    </div>
  );
}
