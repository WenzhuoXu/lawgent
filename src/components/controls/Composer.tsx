/**
 * The composer. While a turn runs it stays open: a message sent then is
 * queued for the running turn (it reaches the agent at its next step) and
 * shows above the box until delivered; ✕ takes it back into the box. Send
 * becomes Stop only while the box is empty, so nothing typed is ever lost.
 */

import { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { client } from "@/api/client";
import { cn, modelName } from "@/lib/utils";

/** Menus as in Google's apps: a floating sheet, roomy rows, small headings. */
const MENU = "w-64 rounded-2xl border-0 bg-surface-bright p-1.5 shadow-[var(--elevation-2)]";
const MENU_HEAD = "px-3 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground";
const MENU_ITEM = "gap-3 rounded-[10px] px-3 py-2 text-sm focus:bg-surface";
import { t } from "@/i18n";
import type { ChatSettings, RuntimeOptions } from "@/types/chat";

export type Queued = { id: string; text: string; state: "pending" | "next" };

export function Composer({
  runtime,
  settings,
  setSettings,
  busy,
  onSend,
  onStop,
  chatId,
  ensureChat,
  prefill,
  queued,
  onTakeBack,
  quote,
  onClearQuote,
  hasMessages,
}: {
  runtime: RuntimeOptions | null;
  settings: ChatSettings;
  setSettings: (fn: (s: ChatSettings) => ChatSettings) => void;
  busy: boolean;
  onSend: (text: string, attachmentPaths: string[]) => void;
  onStop: () => void;
  chatId: string | null;
  /** creates the chat when a file is attached before the first message */
  ensureChat: () => Promise<string>;
  prefill?: { text: string; n: number };
  queued: Queued[];
  onTakeBack: (q: Queued) => void;
  quote: string | null;
  onClearQuote: () => void;
  hasMessages: boolean;
}) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Array<{ path: string; name: string }>>([]);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  const lastPrefill = useRef(0);
  useEffect(() => {
    if (prefill && prefill.n !== lastPrefill.current) {
      lastPrefill.current = prefill.n;
      setText(prefill.text);
      boxRef.current?.focus();
    }
  }, [prefill]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useEffect(() => {
    if (quote) boxRef.current?.focus();
  }, [quote]);

  const skills = runtime?.skills ?? [];
  const models = runtime?.models?.[settings.provider] ?? [settings.model];
  const efforts = runtime?.reasoning_efforts ?? ["low", "medium", "high", "max"];

  const submit = () => {
    const body = text.trim();
    if (!body || uploading) return;
    const withQuote = quote ? `> ${quote.replace(/\n+/g, " ")}\n\n${body}` : body;
    onSend(withQuote, attachments.map((a) => a.path));
    setText("");
    setAttachments([]);
    if (quote) onClearQuote();
  };

  const upload = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    const id = chatId ?? (await ensureChat());
    for (const file of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const res = await client.uploadToChat(id, file);
        setAttachments((a) => [...a, { path: res.path, name: res.filename }]);
      } catch {
        /* the chip simply does not appear */
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const showStop = busy && !text.trim();
  const placeholder = busy ? t.placeholderBusy : hasMessages ? t.placeholderFollowUp : t.placeholder;

  return (
    <div className="flex flex-col gap-2">
      {queued.map((q) => (
        <div
          key={q.id}
          className="enter-spring flex items-center gap-2.5 rounded-2xl bg-primary-container py-2 pl-3.5 pr-2 text-sm text-on-primary-container"
        >
          <Icon name="schedule" size={18} />
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-medium opacity-85">
              {t.queued} · {q.state === "next" ? t.queuedNext : t.queuedHint}
            </div>
            <div className="truncate">{q.text}</div>
          </div>
          <button
            className="press flex size-8 items-center justify-center rounded-full hover:bg-on-primary-container/10"
            onClick={() => {
              onTakeBack(q);
              setText((cur) => (cur ? `${cur}\n${q.text}` : q.text));
              boxRef.current?.focus();
            }}
            title={t.takeBack}
            aria-label={t.takeBack}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}

      <div
        className={cn(
          "flex flex-col gap-1 rounded-[32px] bg-surface px-2.5 pb-2 pt-2.5 transition-[background-color,box-shadow] duration-200 focus-within:bg-surface-high",
          dragging && "ring-2 ring-primary",
        )}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragging(false);
          upload(e.dataTransfer.files);
        }}
      >
        {quote || attachments.length || uploading ? (
          <div className="flex flex-wrap gap-1.5 px-2 pt-0.5">
            {quote ? (
              <span className="flex max-w-full items-start gap-2 rounded-xl border bg-background py-1.5 pl-2.5 pr-1 text-[13px] text-muted-foreground">
                <Icon name="format_quote" size={18} className="text-primary" />
                <span className="line-clamp-2 min-w-0 flex-1">{quote}</span>
                <button className="rounded-full p-0.5 hover:bg-foreground/10" onClick={onClearQuote} aria-label={t.removeAttachment}>
                  <Icon name="close" size={16} />
                </button>
              </span>
            ) : null}
            {attachments.map((a) => (
              <span key={a.path} className="flex items-center gap-2 rounded-xl border bg-background py-1 pl-1.5 pr-1 text-[13px]">
                <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <Icon name="description" size={16} />
                </span>
                <span className="max-w-56 truncate">{a.name}</span>
                <button
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10"
                  onClick={() => setAttachments((x) => x.filter((y) => y.path !== a.path))}
                  aria-label={t.removeAttachment}
                >
                  <Icon name="close" size={16} />
                </button>
              </span>
            ))}
            {uploading ? <Icon name="progress_activity" size={18} className="m-1 animate-spin text-primary" /> : null}
          </div>
        ) : null}

        <textarea
          ref={boxRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Never send in the middle of an IME composition (Chinese input).
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              upload(e.clipboardData.files);
            }
          }}
          placeholder={placeholder}
          className="max-h-[220px] min-h-7 w-full resize-none bg-transparent px-3 py-1.5 text-base outline-none placeholder:text-muted-foreground"
        />

        <div className="flex items-center gap-0.5">
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          <button
            type="button"
            className="press flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.08]"
            onClick={() => fileRef.current?.click()}
            title={t.attach}
            aria-label={t.attach}
          >
            <Icon name="add" />
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  "press flex h-10 items-center gap-1.5 rounded-full px-3 text-sm hover:bg-foreground/[0.08]",
                  settings.skill_hint ? "text-primary" : "text-muted-foreground",
                )}
              >
                <Icon name="tune" size={18} />
                <span className="max-w-40 truncate">{settings.skill_hint ?? t.tools}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className={cn(MENU, "max-h-96 w-72 overflow-y-auto")}>
              <DropdownMenuLabel className={MENU_HEAD}>{t.method}</DropdownMenuLabel>
              <DropdownMenuItem className={MENU_ITEM} onClick={() => setSettings((s) => ({ ...s, skill_hint: null }))}>
                <Icon name={settings.skill_hint ? "radio_button_unchecked" : "check_circle"} size={18} />
                {t.methodAuto}
              </DropdownMenuItem>
              {skills.map((sk) => (
                <DropdownMenuItem
                  key={sk.name}
                  onClick={() => setSettings((s) => ({ ...s, skill_hint: sk.name }))}
                  className={cn(MENU_ITEM, "items-start")}
                >
                  <Icon
                    name={settings.skill_hint === sk.name ? "check_circle" : "radio_button_unchecked"}
                    size={18}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="block font-mono text-xs">{sk.name}</span>
                    {sk.description ? (
                      <span className="line-clamp-2 text-xs text-muted-foreground">{sk.description}</span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className={MENU_HEAD}>{t.sources}</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={!!settings.enable_web_search}
                onCheckedChange={(v) => setSettings((s) => ({ ...s, enable_web_search: !!v }))}
              >
                {t.webSearch}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={!!settings.enable_web_fetch}
                onCheckedChange={(v) => setSettings((s) => ({ ...s, enable_web_fetch: !!v }))}
              >
                {t.webFetch}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="flex-1" />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="press flex h-10 min-w-0 items-center gap-1 rounded-full px-3 text-sm text-muted-foreground hover:bg-foreground/[0.08]"
              >
                <span className="max-w-44 truncate">
                  <span className="max-sm:hidden">{modelName(settings.model)} · </span>
                  {t.efforts[settings.reasoning_effort ?? ""] ?? settings.reasoning_effort}
                </span>
                <Icon name="expand_more" size={18} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className={MENU}>
              <DropdownMenuLabel className={MENU_HEAD}>{t.model}</DropdownMenuLabel>
              {models.map((m) => (
                <DropdownMenuItem key={m} className={MENU_ITEM} onClick={() => setSettings((s) => ({ ...s, model: m }))}>
                  <Icon
                    name="check_circle"
                    fill
                    size={18}
                    className={m === settings.model ? "text-primary" : "opacity-0"}
                  />
                  <span className="min-w-0">
                    <span className="block">{modelName(m)}</span>
                    {settings.provider === "claude_code" ? (
                      <span className="block text-xs text-muted-foreground">{t.subscriptionNote}</span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className={MENU_HEAD}>{t.reasoning}</DropdownMenuLabel>
              <div className="px-2 pb-2 pt-0.5">
                <div className="flex flex-wrap gap-0.5 rounded-full bg-surface p-[3px]">
                  {efforts.map((r) => (
                    <button
                      key={r}
                      onClick={() => setSettings((s) => ({ ...s, reasoning_effort: r }))}
                      className={cn(
                        "press rounded-full px-2.5 py-1 text-[13px]",
                        r === settings.reasoning_effort
                          ? "bg-surface-bright font-medium text-foreground shadow-[var(--elevation-1)]"
                          : "text-muted-foreground",
                      )}
                    >
                      {t.efforts[r] ?? r}
                    </button>
                  ))}
                </div>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            onClick={showStop ? onStop : submit}
            disabled={!showStop && (!text.trim() || uploading > 0)}
            className={cn(
              "flex size-11 shrink-0 items-center justify-center transition-[border-radius,background-color,transform] duration-[var(--spring-fast-d)] ease-[var(--spring-fast)] active:scale-90",
              showStop
                ? "rounded-[14px] bg-foreground text-background"
                : "rounded-full bg-primary text-primary-foreground disabled:bg-surface-highest disabled:text-muted-foreground",
            )}
            title={showStop ? t.stop : t.send}
            aria-label={showStop ? t.stop : t.send}
          >
            <Icon name={showStop ? "stop" : "arrow_upward"} fill={showStop} />
          </button>
        </div>
      </div>
      {/* The not-legal-advice notice, once, here; exports carry it in their properties. */}
      <p className="text-center text-[11.5px] text-muted-foreground">{t.footnote}</p>
    </div>
  );
}
