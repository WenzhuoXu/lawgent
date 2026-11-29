/**
 * The chat rail. Top: the brand and New chat. Then "Needs you" (the daily
 * run's follow-ups that point at a chat, each with its reason) and "Recent"
 * (a running chat spins; one that finished while you were elsewhere has a
 * dot until opened). Bottom: the plan's usage and Settings. On a wide screen
 * it collapses to an icon rail; on a phone it is a drawer.
 */

import { useState } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";
import { AgentMark } from "@/components/ui/agent-mark";
import { t } from "@/i18n";
import type { ChatSummary, PlanLimit } from "@/types/chat";
import type { HomeAttention } from "@/types/learning";

export function Sidebar({
  chats,
  activeId,
  runningIds,
  unreadIds,
  attention,
  plan,
  onOpen,
  onNew,
  onRename,
  onDelete,
  onOpenSettings,
  open,
  mini,
  onToggleMini,
  onCloseDrawer,
}: {
  chats: ChatSummary[];
  activeId: string | null;
  runningIds: Set<string>;
  unreadIds: Set<string>;
  attention: HomeAttention[];
  /** the plan limit closest to running out, if the plan reports one */
  plan: PlanLimit | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
  open: boolean;
  mini: boolean;
  onToggleMini: () => void;
  onCloseDrawer: () => void;
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const q = query.trim().toLowerCase();
  const filtered = q ? chats.filter((c) => (c.title || "").toLowerCase().includes(q)) : chats;
  const waiting = attention.filter((a) => a.chat_id && chats.some((c) => c.id === a.chat_id)).slice(0, 4);
  const hideInMini = mini && "md:hidden";

  const row = (c: ChatSummary) => {
    const live = runningIds.has(c.id);
    const unread = !live && unreadIds.has(c.id);
    const active = c.id === activeId;
    return (
      <div
        key={c.id}
        className={cn(
          "group flex min-w-0 items-center rounded-full text-sm transition-colors",
          active ? "bg-secondary-container font-medium text-on-secondary-container" : "hover:bg-foreground/[0.07]",
        )}
        title={c.title || t.untitled}
      >
        <button className="flex min-w-0 flex-1 items-center gap-2.5 py-[9px] pl-3 pr-1 text-left" onClick={() => onOpen(c.id)}>
          <span className="flex w-4 shrink-0 justify-center">
            {live ? (
              <Icon name="progress_activity" size={16} className="animate-spin text-primary" />
            ) : unread ? (
              <span className="size-2 rounded-full bg-primary" />
            ) : null}
          </span>
          <span className="min-w-0 flex-1 truncate">{c.title || t.untitled}</span>
        </button>
        <span className="hidden shrink-0 items-center pr-1.5 group-hover:flex">
          <button
            className="rounded-full p-1 text-muted-foreground hover:bg-foreground/10"
            onClick={() => {
              const title = window.prompt(t.renamePrompt, c.title);
              if (title != null) onRename(c.id, title);
            }}
            title={t.rename}
            aria-label={t.rename}
          >
            <Icon name="edit" size={16} />
          </button>
          <button
            className="rounded-full p-1 text-muted-foreground hover:bg-foreground/10"
            onClick={() => onDelete(c.id)}
            title={t.delete}
            aria-label={t.delete}
          >
            <Icon name="delete" size={16} />
          </button>
        </span>
      </div>
    );
  };

  const pct = plan?.percent != null ? Math.round(plan.percent) : null;

  return (
    <aside
      className={cn(
        "z-40 flex h-dvh min-w-0 flex-col overflow-hidden bg-surface px-2 py-2.5",
        "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-[min(300px,86vw)] max-md:shadow-[var(--elevation-2)]",
        "max-md:transition-transform max-md:duration-[var(--spring-d)] max-md:ease-[var(--spring)]",
        open ? "max-md:translate-x-0" : "max-md:-translate-x-[105%]",
      )}
    >
      <div className={cn("flex items-center gap-1 px-1 pb-2.5", mini && "md:justify-center")}>
        <button
          className="press flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.08]"
          onClick={() => (window.innerWidth < 768 ? onCloseDrawer() : onToggleMini())}
          title={mini ? t.expand : t.collapse}
          aria-label={mini ? t.expand : t.collapse}
        >
          <Icon name="menu" />
        </button>
        <span className={cn("flex min-w-0 items-center gap-2 pl-1 text-base font-medium", hideInMini)}>
          <AgentMark size={24} />
          <span className="truncate">{t.brand}</span>
        </span>
      </div>

      <button
        onClick={onNew}
        className={cn(
          "press mx-1 mb-3.5 flex h-12 shrink-0 items-center gap-3 rounded-2xl bg-surface-bright px-4 text-sm font-medium shadow-[var(--elevation-1)]",
          mini && "md:mx-auto md:w-12 md:justify-center md:px-0",
        )}
        title={t.newChat}
      >
        <Icon name="edit_square" />
        <span className={cn(hideInMini)}>{t.newChat}</span>
      </button>

      <nav className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", mini && "md:invisible")}>
        {waiting.length ? (
          <>
            <h6 className="px-3 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">{t.needsYou}</h6>
            <div className="mb-2 flex flex-col gap-px">
              {waiting.map((a) => (
                <button
                  key={a.title}
                  onClick={() => a.chat_id && onOpen(a.chat_id)}
                  className="flex min-w-0 items-start gap-2.5 rounded-[18px] py-2 pl-3 pr-2 text-left text-sm hover:bg-foreground/[0.07]"
                >
                  <span className="flex w-4 shrink-0 justify-center pt-1.5">
                    <span className="size-2 rounded-full bg-[var(--review)]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{a.title}</span>
                    {a.detail ? <span className="block truncate text-xs text-muted-foreground">{a.detail}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : null}
        <div className="flex items-center pb-1 pl-3 pr-1">
          <h6 className="flex-1 text-xs font-medium text-muted-foreground">{t.recent}</h6>
          <button
            className="rounded-full p-1 text-muted-foreground hover:bg-foreground/10"
            onClick={() => setSearching((v) => !v)}
            title={t.searchChats}
            aria-label={t.searchChats}
          >
            <Icon name="search" size={18} />
          </button>
        </div>
        {searching ? (
          <div className="mx-1 mb-1.5 flex items-center gap-2 rounded-full bg-surface-bright px-3.5 py-2 text-sm">
            <input
              autoFocus
              className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
              placeholder={t.searchChats}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && (setQuery(""), setSearching(false))}
            />
          </div>
        ) : null}
        <div className="flex flex-col gap-px">{filtered.map(row)}</div>
      </nav>

      <div className="flex flex-col gap-0.5 pt-2">
        {pct != null ? (
          <button
            onClick={onOpenSettings}
            className={cn(
              "flex items-center gap-2.5 rounded-full px-3 py-1.5 text-[12.5px] text-muted-foreground hover:bg-foreground/[0.06]",
              hideInMini,
            )}
            title={t.planLimits}
          >
            <Icon name="schedule" size={18} />
            <span className="whitespace-nowrap">{t.planShort(pct)}</span>
            <span className="h-1 min-w-10 flex-1 overflow-hidden rounded-full bg-surface-highest">
              <span
                className={cn("block h-full rounded-full", pct >= 90 ? "bg-[var(--dnf)]" : "bg-primary")}
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </span>
          </button>
        ) : null}
        <button
          onClick={onOpenSettings}
          className={cn(
            "flex items-center gap-2.5 rounded-full px-3 py-2 text-sm hover:bg-foreground/[0.06]",
            mini && "md:justify-center md:px-0",
          )}
          title={t.settings}
        >
          <Icon name="settings" />
          <span className={cn(hideInMini)}>{t.settings}</span>
        </button>
      </div>
    </aside>
  );
}
