/**
 * The preview pane's state: whether it is open, which tab it shows (the file,
 * the turn's sources, the turn's activity), and which file.
 *
 * A file is a published web page (`/view/…`) or any other deliverable of the
 * chat, previewed through `/api/chats/{id}/artifacts/{id}/preview`. While a
 * turn streams, `follow` opens a file the first time it appears and refreshes
 * it on each rewrite — only while the pane still shows it, so a pane the user
 * closed stays closed. On a phone the pane is a full-screen sheet, so it opens
 * only when tapped.
 */

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

export type PreviewItem =
  | { kind?: "page"; url: string; filename: string; rev: string; downloadUrl?: string }
  | {
      kind: "artifact";
      chatId: string;
      artifactId: string;
      filename: string;
      downloadUrl?: string;
      viewUrl?: string;
      rev?: string;
    };

export type PaneTab = "file" | "sources" | "activity";

export type PagePreview = {
  open: boolean;
  tab: PaneTab;
  item: PreviewItem | null;
  /** back-compat: the open page, when the item is a web page */
  page: Extract<PreviewItem, { url: string }> | null;
  show: (item: PreviewItem) => void;
  /** @deprecated use `show` */
  openPage: (item: PreviewItem) => void;
  showTab: (tab: PaneTab) => void;
  close: () => void;
  /** close and forget the file (another chat was opened) */
  reset: () => void;
  toggle: () => void;
  follow: (item: PreviewItem) => void;
  /** quote a passage of the previewed file into the composer */
  quote: (text: string, ask?: boolean) => void;
};

const noop = () => {};

export const PagePreviewContext = createContext<PagePreview>({
  open: false,
  tab: "file",
  item: null,
  page: null,
  show: noop,
  openPage: noop,
  showTab: noop,
  close: noop,
  reset: noop,
  toggle: noop,
  follow: noop,
  quote: noop,
});

export function usePagePreview(): PagePreview {
  return useContext(PagePreviewContext);
}

export function itemKey(item: PreviewItem | null): string {
  if (!item) return "";
  return item.kind === "artifact" ? `a:${item.artifactId}` : `p:${item.url}`;
}

export function wideScreen(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(min-width: 1024px)").matches;
}

/** The state behind the provider; App owns it because it lays out the pane. */
export function usePagePreviewState(onQuote: (text: string, ask?: boolean) => void): PagePreview {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PaneTab>("file");
  const [item, setItem] = useState<PreviewItem | null>(null);
  const followed = useRef(new Set<string>());
  const quoteRef = useRef(onQuote);
  quoteRef.current = onQuote;

  const show = useCallback((p: PreviewItem) => {
    setItem(p);
    setTab("file");
    setOpen(true);
  }, []);
  const showTab = useCallback((t: PaneTab) => {
    setTab(t);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const reset = useCallback(() => {
    setOpen(false);
    setItem(null);
    setTab("file");
  }, []);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const follow = useCallback((p: PreviewItem) => {
    const key = itemKey(p);
    if (!followed.current.has(key)) {
      followed.current.add(key);
      if (wideScreen()) {
        setItem(p);
        setTab("file");
        setOpen(true);
        return;
      }
    }
    setItem((cur) => (cur && itemKey(cur) === key && cur.rev !== p.rev ? { ...cur, ...p } : cur));
  }, []);
  const quote = useCallback((text: string, ask?: boolean) => quoteRef.current(text, ask), []);

  return useMemo(() => {
    const page = item && item.kind !== "artifact" ? item : null;
    return { open, tab, item, page, show, openPage: show, showTab, close, reset, toggle, follow, quote };
  }, [open, tab, item, show, showTab, close, reset, toggle, follow, quote]);
}
