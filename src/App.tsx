import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { Conversation, ConversationContent } from "@/components/ai-elements/conversation";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { RenderMessageParts } from "@/components/parts/renderMessageParts";
import { MessageActions } from "@/components/parts/MessageActions";
import { PreviewPane } from "@/components/layout/PreviewPane";
import { Sidebar } from "@/components/layout/Sidebar";
import { PagePreviewContext, usePagePreviewState } from "@/lib/pagePreview";
import { Composer, type Queued } from "@/components/controls/Composer";
import { SettingsDialog } from "@/components/controls/SettingsDialog";
import { Icon } from "@/components/ui/icon";
import { AgentMark } from "@/components/ui/agent-mark";
import { client } from "@/api/client";
import { useChatSessions, useActiveChat } from "@/hooks/useChatSessions";
import type { MessagePart } from "@/lib/foldChunks";
import type { SteerData } from "@/lib/dataParts";
import { cn } from "@/lib/utils";
import { useTheme } from "@/hooks/useTheme";
import { t } from "@/i18n";
import type { ChatSettings, ChatSummary, PlanLimit, RuntimeOptions } from "@/types/chat";
import type { HomeCard, HomePage } from "@/types/learning";

const DEFAULT_SETTINGS: ChatSettings = {
  provider: "claude_code",
  model: "claude-opus-5-5",
  reasoning_effort: "medium",
  answer_length: "auto",
  enable_web_search: true,
  enable_web_fetch: true,
};

const MINI_KEY = "legal-helper-rail-mini";

function readMini(): boolean {
  try {
    return localStorage.getItem(MINI_KEY) === "1";
  } catch {
    return false;
  }
}

export default function App() {
  const { theme, setTheme } = useTheme();
  const [runtime, setRuntime] = useState<RuntimeOptions | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [settings, setSettings] = useState<ChatSettings>(DEFAULT_SETTINGS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mini, setMini] = useState(readMini);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const [quote, setQuote] = useState<string | null>(null);
  // Messages sent while a turn runs, per chat, until the agent reads them.
  const [queued, setQueued] = useState<Record<string, Queued[]>>({});
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  // Chats whose turn finished while another chat was on screen.
  const [unreadIds, setUnreadIds] = useState<Set<string>>(new Set());
  const [home, setHome] = useState<HomePage>({});
  const [plan, setPlan] = useState<PlanLimit | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const sessions = useChatSessions({
    getSettings: () => settingsRef.current,
    getSkillHint: () => settingsRef.current.skill_hint ?? null,
    onSideChannel: (_chatId, name) => {
      if (name === "chat_updated") client.listChats().then((r) => setChats(r.chats ?? []));
    },
  });
  const { activeId } = sessions;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  useEffect(() => {
    if (activeId) setUnreadIds((u) => (u.has(activeId) ? new Set([...u].filter((x) => x !== activeId)) : u));
  }, [activeId]);

  // The front page (the daily run's cards and follow-ups) and the plan's usage.
  useEffect(() => {
    client.home().then((h) => setHome(h ?? {})).catch(() => {});
  }, []);
  const loadPlan = useCallback(() => {
    client
      .usage()
      .then((u) => {
        const limits = (u.subscription?.limits ?? []).filter((l) => l.applies !== false && typeof l.percent === "number");
        setPlan(limits.sort((x, y) => (y.percent ?? 0) - (x.percent ?? 0))[0] ?? null);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadPlan();
    const id = window.setInterval(loadPlan, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [loadPlan]);
  const chat = useActiveChat(sessions.activeChat);

  const preview = usePagePreviewState(
    useCallback((text: string, ask?: boolean) => {
      setQuote(text);
      if (ask) setPrefill((p) => ({ text: t.pane.askSourcePrompt, n: p.n + 1 }));
    }, []),
  );
  const resetPreview = preview.reset;
  useEffect(() => resetPreview(), [activeId, resetPreview]);

  useEffect(() => {
    try {
      localStorage.setItem(MINI_KEY, mini ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [mini]);

  useEffect(() => {
    client.runtimeOptions().then((r) => {
      setRuntime(r);
      setSettings((s) => ({ ...DEFAULT_SETTINGS, ...s, ...r.defaults }));
    });
    client.listChats().then((r) => setChats(r.chats ?? []));
  }, []);

  // Chats answering in the background show a live indicator in the rail.
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = sessions.runningIds();
      setRunningIds((prev) => {
        if (prev.size === next.size && [...next].every((x) => prev.has(x))) return prev;
        const finished = [...prev].filter((x) => !next.has(x) && x !== activeIdRef.current);
        if (finished.length) setUnreadIds((u) => new Set([...u, ...finished]));
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessions.runningIds]);

  const busy = chat.status === "streaming" || chat.status === "submitted";

  // When a turn ends: refresh the chat list (the title is written after the
  // stream closes), and send what was queued but never read as the next message.
  const prevStatusRef = useRef<string>("");
  useEffect(() => {
    const was = prevStatusRef.current;
    prevStatusRef.current = chat.status;
    if (was && was !== "ready" && chat.status === "ready") {
      const refresh = () => client.listChats().then((r) => setChats(r.chats ?? []));
      refresh();
      loadPlan();
      const timers = [3000, 8000, 15000].map((ms) => window.setTimeout(refresh, ms));
      return () => timers.forEach((x) => window.clearTimeout(x));
    }
  }, [chat.status]);

  const openChat = useCallback(
    async (id: string) => {
      setDrawerOpen(false);
      const detail = await client.getChat(id).catch(() => null);
      if (detail?.chat.settings) setSettings((s) => ({ ...s, ...detail.chat.settings }));
      await sessions.open(id);
    },
    [sessions],
  );

  const newChat = useCallback(async () => {
    const fresh = { ...DEFAULT_SETTINGS, ...(runtime?.defaults ?? {}) };
    settingsRef.current = fresh;
    setSettings(fresh);
    const id = await sessions.create();
    setChats((c) => [{ id, title: t.newChat, created_at: "", updated_at: "" }, ...c.filter((x) => x.id !== id)]);
    setDrawerOpen(false);
    return id;
  }, [sessions, runtime]);

  const ensureChat = useCallback(async () => activeId ?? (await newChat()), [activeId, newChat]);

  const sendNow = useCallback(
    async (text: string, attachmentPaths: string[]) => {
      let target = sessions.activeChat;
      if (!target) {
        const id = await sessions.create();
        setChats((c) => [{ id, title: text.slice(0, 40), created_at: "", updated_at: "" }, ...c]);
        target = sessions.getOrCreate(id);
      }
      const parts: MessagePart[] = [
        { type: "text", text },
        ...attachmentPaths.map((p) => ({ type: "data-file", id: p, data: { path: p } }) as MessagePart),
      ];
      target.sendMessage({ role: "user", parts } as unknown as UIMessage);
    },
    [sessions],
  );

  const handleSend = useCallback(
    async (text: string, attachmentPaths: string[]) => {
      if (busy && activeId && !attachmentPaths.length) {
        const item: Queued = { id: `${Date.now()}`, text, state: "pending" };
        setQueued((q) => ({ ...q, [activeId]: [...(q[activeId] ?? []), item] }));
        const r = await client.steer(activeId, text).catch(() => ({ accepted: false }));
        if (!r.accepted) {
          setQueued((q) => ({
            ...q,
            [activeId]: (q[activeId] ?? []).map((x) => (x.id === item.id ? { ...x, state: "next" } : x)),
          }));
        }
        return;
      }
      await sendNow(text, attachmentPaths);
    },
    [busy, activeId, sendNow],
  );

  const takeBack = useCallback(
    (item: Queued) => {
      if (!activeId) return;
      setQueued((q) => ({ ...q, [activeId]: (q[activeId] ?? []).filter((x) => x.id !== item.id) }));
      if (item.state === "pending") client.unsteer(activeId, item.text).catch(() => {});
    },
    [activeId],
  );

  const activeChat = chats.find((c) => c.id === activeId) ?? null;
  const hasMessages = chat.messages.length > 0;
  const lastAssistant = [...chat.messages].reverse().find((m) => m.role === "assistant");
  const lastParts = (lastAssistant?.parts as unknown as MessagePart[] | undefined) ?? [];

  // A queued message disappears once the agent has read it.
  const delivered = useMemo(
    () =>
      new Set(
        lastParts.filter((p) => p.type === "data-steer").map((p) => (p as unknown as { data: SteerData }).data.text.trim()),
      ),
    [lastParts],
  );
  const myQueue = (activeId ? queued[activeId] : undefined) ?? [];
  useEffect(() => {
    if (!activeId || !myQueue.some((x) => delivered.has(x.text.trim()))) return;
    setQueued((q) => ({ ...q, [activeId]: (q[activeId] ?? []).filter((x) => !delivered.has(x.text.trim())) }));
  }, [activeId, delivered, myQueue]);

  // Never read before the turn ended: send it as the next message.
  useEffect(() => {
    if (busy || !activeId || !myQueue.length) return;
    const text = myQueue.map((x) => x.text).join("\n\n");
    setQueued((q) => ({ ...q, [activeId]: [] }));
    sendNow(text, []);
  }, [busy, activeId, myQueue, sendNow]);


  const composer = (
    <Composer
      runtime={runtime}
      settings={settings}
      setSettings={setSettings}
      busy={busy}
      onSend={handleSend}
      onStop={() => chat.stop()}
      chatId={activeId}
      ensureChat={ensureChat}
      prefill={prefill}
      queued={myQueue}
      onTakeBack={takeBack}
      quote={quote}
      onClearQuote={() => setQuote(null)}
      hasMessages={hasMessages}
    />
  );

  return (
    <PagePreviewContext.Provider value={preview}>
      <div
        className={cn(
          "grid h-dvh grid-cols-1 transition-[grid-template-columns] duration-[var(--spring-d)] ease-[var(--spring)]",
          mini ? "md:grid-cols-[72px_minmax(0,1fr)]" : "md:grid-cols-[272px_minmax(0,1fr)]",
          preview.open && (mini ? "lg:grid-cols-[72px_minmax(0,1fr)_minmax(0,46%)]" : "lg:grid-cols-[272px_minmax(0,1fr)_minmax(0,44%)]"),
        )}
      >
        <Sidebar
          chats={chats}
          activeId={activeId}
          runningIds={runningIds}
          onOpen={openChat}
          onNew={newChat}
          onRename={(id, title) =>
            client.patchChat(id, { title }).then(() => client.listChats().then((r) => setChats(r.chats ?? [])))
          }
          onDelete={(id) => client.deleteChat(id).then(() => setChats((c) => c.filter((x) => x.id !== id)))}
          onOpenSettings={() => setSettingsOpen(true)}
          open={drawerOpen}
          mini={mini}
          onToggleMini={() => setMini((v) => !v)}
          onCloseDrawer={() => setDrawerOpen(false)}
          unreadIds={unreadIds}
          attention={home.attention ?? []}
          plan={plan}
        />

        <main className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-background">
          <header className="flex h-14 shrink-0 items-center gap-2 pl-4 pr-3">
            <button
              className="press flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.08] md:hidden"
              onClick={() => setDrawerOpen(true)}
              aria-label={t.menu}
            >
              <Icon name="menu" />
            </button>
            <span className="min-w-0 truncate text-base">{hasMessages ? activeChat?.title ?? "" : ""}</span>
            <span className="ml-auto hidden whitespace-nowrap rounded-lg border px-2.5 py-0.5 text-xs text-muted-foreground sm:inline">
              {t.notLegalAdvice}
            </span>
            <button
              className={cn(
                "press ml-auto flex size-10 shrink-0 items-center justify-center rounded-full transition-colors sm:ml-0",
                preview.open ? "bg-secondary-container text-on-secondary-container" : "text-muted-foreground hover:bg-foreground/[0.08]",
              )}
              onClick={preview.toggle}
              title={t.previewPane}
              aria-label={t.previewPane}
            >
              <Icon name="dock_to_right" />
            </button>
          </header>

          {!hasMessages ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Home
                home={home}
                composer={composer}
                onOpenChat={openChat}
                onPick={(prompt, skill) => {
                  if (skill) setSettings((s) => ({ ...s, skill_hint: skill }));
                  setPrefill((p) => ({ text: prompt, n: p.n + 1 }));
                }}
              />
            </div>
          ) : (
            <>
              <Conversation className="min-h-0 flex-1">
                <ConversationContent className="mx-auto w-full max-w-[800px] px-4 py-6 sm:px-6">
                  {chat.messages.map((m, idx) => {
                    const isLast = idx === chat.messages.length - 1;
                    return (
                      <Message key={m.id} from={m.role}>
                        <MessageContent>
                          {m.role === "assistant" ? (
                            <AssistantTurn streaming={busy && isLast}>
                              <RenderMessageParts
                                parts={m.parts as unknown as MessagePart[]}
                                isStreaming={busy && isLast}
                                chatId={activeId}
                              />
                              {!busy || !isLast ? (
                                <MessageActions
                                  chatId={activeId}
                                  messageId={m.id}
                                  parts={m.parts as unknown as MessagePart[]}
                                  onRegenerate={isLast ? () => chat.regenerate() : undefined}
                                />
                              ) : null}
                            </AssistantTurn>
                          ) : (
                            <UserBubble parts={m.parts as unknown as MessagePart[]} />
                          )}
                        </MessageContent>
                      </Message>
                    );
                  })}
                </ConversationContent>
              </Conversation>
              <div className="mx-auto flex w-full max-w-[800px] shrink-0 flex-col gap-2 px-3 pb-3 sm:px-6">
                {composer}
              </div>
            </>
          )}
        </main>

        <PreviewPane parts={lastParts} />

        {drawerOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setDrawerOpen(false)} />}

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          runtime={runtime}
          settings={settings}
          setSettings={setSettings}
          theme={theme}
          setTheme={setTheme}
        />
      </div>
    </PagePreviewContext.Provider>
  );
}

/** An answer: the agent's mark beside it, morphing while it works. */
function AssistantTurn({ streaming, children }: { streaming: boolean; children: React.ReactNode }) {
  return (
    <div className="flex gap-3.5">
      <AgentMark size={30} working={streaming} className="mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function UserBubble({ parts }: { parts: MessagePart[] }) {
  const text = parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");
  const files = parts.filter((p) => p.type === "data-file") as Array<{ data: { path: string } }>;
  const quoteMatch = text.match(/^> (.+)\n\n([\s\S]*)$/);
  return (
    <div className="flex flex-col items-end gap-1.5">
      {quoteMatch ? (
        <div className="flex max-w-[85%] items-start gap-1.5 text-[13px] text-muted-foreground">
          <Icon name="format_quote" size={16} className="mt-0.5 text-primary" />
          <span className="line-clamp-2">{quoteMatch[1]}</span>
        </div>
      ) : null}
      <div className="whitespace-pre-wrap">{quoteMatch ? quoteMatch[2] : text}</div>
      {files.map((f, i) => (
        <span key={i} className="flex items-center gap-1.5 rounded-xl border bg-background px-2 py-1 text-xs text-muted-foreground">
          <Icon name="attach_file" size={15} />
          {f.data.path.split("/").pop()}
        </span>
      ))}
    </div>
  );
}

/** A front-page card's icon: the Material symbol the built-in cards name,
 * or one chosen from the card's words (the daily run writes an emoji). */
function cardIcon(c: HomeCard): string {
  if (/^[a-z_]+$/.test(c.icon)) return c.icon;
  const text = `${c.title} ${c.sub} ${c.skill ?? ""}`;
  if (/contract|合同|审查|review/i.test(text)) return "fact_check";
  if (/ppt|deck|slide|课件|汇报|演示|讲稿/i.test(text)) return "slideshow";
  if (/表|excel|sheet|指标|统计|问卷/i.test(text)) return "table_chart";
  if (/意见|备忘|memo|opinion|报告/i.test(text)) return "article";
  if (/航|aviation|flight|旅客|承运/i.test(text)) return "flight";
  if (/法条|检索|statute|search/i.test(text)) return "gavel";
  return "edit_note";
}

function Home({
  home,
  composer,
  onPick,
  onOpenChat,
}: {
  home: HomePage;
  composer: React.ReactNode;
  /** Prefill the composer (never auto-send) so the user can edit first. */
  onPick: (prompt: string, skill?: string) => void;
  onOpenChat: (id: string) => void;
}) {
  const cards: HomeCard[] = (home.cards?.length ? home.cards : t.taskChips).slice(0, 4);
  // Follow-ups tied to a chat sit in the sidebar under "Needs you"; the rest here.
  const attention = (home.attention ?? []).filter((a) => !a.chat_id).slice(0, 4);
  const news = home.news ?? [];
  const hour = new Date().getHours();
  const hello = t.hello[hour < 12 ? 0 : hour < 18 ? 1 : 2];

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col px-4 sm:px-6">
      {/* The first screen: greeting, the composer at its centre, suggestions. */}
      <div className="flex min-h-[calc(100dvh-56px-24px)] flex-col justify-center gap-[22px] pb-10 pt-6">
        <h1 className="text-[clamp(30px,4.2vw,44px)] font-medium leading-[1.15] tracking-[-0.02em] [text-wrap:balance]">
          <span className="text-agent-gradient">{hello}</span>
          <span className="block text-muted-foreground/70">{t.helloSub}</span>
        </h1>
        {composer}
        <div className="flex flex-wrap gap-2">
          {cards.map((c) => (
            <button
              key={c.title}
              onClick={() => onPick(c.prompt, c.skill)}
              className="press flex h-9 max-w-full items-center gap-2 rounded-[10px] border bg-background px-3.5 text-sm text-muted-foreground hover:bg-surface"
              title={c.sub || t.prefillHint}
            >
              <Icon name={cardIcon(c)} size={18} className="text-primary" />
              <span className="truncate">{c.title}</span>
            </button>
          ))}
        </div>
        {attention.length ? (
          <section className="flex flex-col gap-2.5">
            <h2 className="text-[12.5px] font-medium text-muted-foreground">{t.needsAttention}</h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {attention.map((a) => (
                <button
                  key={a.title}
                  className="press flex flex-col gap-1 rounded-2xl bg-surface px-4 py-3.5 text-left transition-colors hover:bg-surface-high"
                  onClick={() => (a.chat_id ? onOpenChat(a.chat_id) : a.prompt ? onPick(a.prompt) : undefined)}
                  title={a.chat_id ? t.openChat : a.prompt ? t.prefillHint : undefined}
                >
                  <span className="flex items-start gap-1.5 text-[14.5px] font-medium">
                    <Icon name="schedule" size={16} className="mt-0.5 text-[var(--review)]" />
                    <span className="line-clamp-2">{a.title}</span>
                  </span>
                  {a.detail ? <span className="line-clamp-2 text-[13px] text-muted-foreground">{a.detail}</span> : null}
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {news.length ? (
        <section className="flex flex-col gap-1 pb-10">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[12.5px] font-medium text-muted-foreground">{home.news_heading || t.todaysNews}</h2>
            <span className="text-[11px] text-muted-foreground/80">
              {home.date ? `${t.newsUpdated(home.date)} · ` : ""}
              {t.newsUnverified}
            </span>
          </div>
          <ul className="flex flex-col">
            {news.map((n) => (
              <li key={n.url} className="flex flex-col gap-0.5 rounded-xl px-3 py-2.5 hover:bg-surface-low">
                <a href={n.url} target="_blank" rel="noreferrer noopener" className="text-sm font-medium hover:text-primary">
                  {n.title}
                </a>
                <span className="text-xs text-muted-foreground">
                  {[n.source, n.date].filter(Boolean).join(" · ")}
                  {n.why ? ` — ${n.why}` : ""}
                </span>
                <button
                  className="w-fit text-[11.5px] text-muted-foreground hover:text-primary"
                  onClick={() => onPick(t.checkNewsPrompt(n.title, n.url))}
                >
                  ↳ {t.checkNews}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
