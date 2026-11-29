import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { client } from "@/api/client";
import { PlanLimitBars } from "@/components/parts/ClaudeCodeParts";
import { cn } from "@/lib/utils";
import type { ThemeId } from "@/hooks/useTheme";
import { localePref, setLocalePref, t as tr, type LocalePref } from "@/i18n";
import type {
  AnswerLength,
  ChatSettings,
  ProviderId,
  RuntimeOptions,
  PlanUsage,
  UsageSummary,
} from "@/types/chat";
import type { LearningOverview } from "@/types/learning";

const PROVIDER_LABEL: Record<ProviderId, string> = {
  claude_code: tr.providerClaudeCode,
  openai: "OpenAI",
  anthropic: "Anthropic",
};

const THEME_OPTIONS: ThemeId[] = ["system", "light", "dark"];
const LANGUAGE_OPTIONS: LocalePref[] = ["system", "zh", "en"];

/** "auto" lets the author size each answer from the request; the others pin
 * it. An explicit length request in the message always wins. */
const ANSWER_LENGTHS: Array<{ id: AnswerLength; label: string }> = (["auto", "brief", "focused", "full"] as AnswerLength[]).map(
  (id) => ({ id, label: tr.lengths[id] ?? id }),
);

export function SettingsDialog({
  open,
  onClose,
  runtime,
  settings,
  setSettings,
  theme,
  setTheme,
}: {
  open: boolean;
  onClose: () => void;
  runtime: RuntimeOptions | null;
  settings: ChatSettings;
  setSettings: (fn: (s: ChatSettings) => ChatSettings) => void;
  theme: ThemeId;
  setTheme: (t: ThemeId) => void;
}) {
  const lang = localePref();
  const providers = runtime?.providers ?? ["openai", "anthropic"];
  const models = runtime?.models[settings.provider] ?? [settings.model];
  const efforts = runtime?.reasoning_efforts ?? ["none", "low", "medium", "high", "xhigh", "max"];

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? undefined : onClose())}>
      <DialogContent className="max-h-[85dvh] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{tr.settings}</DialogTitle>
          <DialogDescription>{tr.settingsSub}</DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[calc(85dvh-70px)] flex-col gap-6 overflow-y-auto px-5 py-5">
          {/* Model / provider / reasoning */}
          <Section title={tr.model}>
            <Field label={tr.provider}>
              <div className="flex flex-wrap gap-1.5">
                {providers.map((prov) => (
                  <SegButton
                    key={prov}
                    active={prov === settings.provider}
                    onClick={() =>
                      setSettings((s) => ({
                        ...s,
                        provider: prov as ProviderId,
                        model: runtime?.models[prov as ProviderId]?.[0] ?? s.model,
                      }))
                    }
                  >
                    {PROVIDER_LABEL[prov as ProviderId] ?? prov}
                  </SegButton>
                ))}
              </div>
            </Field>

            <Field label={tr.model}>
              <select
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring"
                value={settings.model}
                onChange={(e) => setSettings((s) => ({ ...s, model: e.target.value }))}
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </Field>

            {/* The effort dial applies to both providers (Anthropic maps it onto
                adaptive thinking + output_config.effort). */}
            <Field label={tr.reasoning}>
              <div className="flex flex-wrap gap-1.5">
                {efforts.map((r) => (
                  <SegButton
                    key={r}
                    active={r === settings.reasoning_effort}
                    onClick={() => setSettings((s) => ({ ...s, reasoning_effort: r }))}
                  >
                    {r}
                  </SegButton>
                ))}
              </div>
            </Field>

            <Field label={tr.answerLength}>
              <div className="flex flex-wrap gap-1.5">
                {ANSWER_LENGTHS.map((l) => (
                  <SegButton
                    key={l.id}
                    active={(settings.answer_length ?? "auto") === l.id}
                    onClick={() => setSettings((s) => ({ ...s, answer_length: l.id }))}
                  >
                    {l.label}
                  </SegButton>
                ))}
              </div>
            </Field>
          </Section>

          {/* Appearance */}
          <Section title={tr.appearance}>
            <Field label={tr.language}>
              <div className="flex flex-wrap gap-1.5">
                {LANGUAGE_OPTIONS.map((id) => (
                  <SegButton key={id} active={id === lang} onClick={() => id !== lang && setLocalePref(id)}>
                    {tr.languages[id]}
                  </SegButton>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{tr.languageHint}</p>
            </Field>
            <Field label={tr.theme}>
              <div className="flex flex-wrap gap-1.5">
                {THEME_OPTIONS.map((id) => (
                  <SegButton key={id} active={id === theme} onClick={() => setTheme(id)}>
                    {tr.themes[id]}
                  </SegButton>
                ))}
              </div>
            </Field>
          </Section>

          {/* Practice memory */}
          <Section title={tr.learned}>
            <PracticeNotes open={open} />
          </Section>

          {/* Cost center */}
          <Section title={tr.usage}>
            <CostCenter open={open} />
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const KIND_LABEL: Record<string, string> = tr.kind;

/**
 * The practice notes the author reads: the standing profile, the lessons
 * (each with how often it reached a request), and the last daily run. A
 * lesson that is wrong can be deleted here; the files themselves live in
 * `state/learning/` and can be edited by hand.
 */
function PracticeNotes({ open }: { open: boolean }) {
  const [data, setData] = useState<LearningOverview | null>(null);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = () => client.learning().then(setData).catch(() => setData(null));
  useEffect(() => {
    if (!open) return;
    load();
  }, [open]);
  // While a run is going, look again every 15 s so the panel shows its result.
  useEffect(() => {
    if (!open || !data?.running) return;
    const t = window.setInterval(load, 15000);
    return () => window.clearInterval(t);
  }, [open, data?.running]);

  if (!data) return <div className="text-xs text-muted-foreground">{tr.noNotes}</div>;
  const st = data.state;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {data.running
            ? tr.updating
            : st.last_run_date
              ? tr.lastUpdated(st.last_run_date, st.status === "error")
              : tr.neverUpdated}
          {data.enabled ? tr.dailyOn : tr.dailyOff}
        </span>
        <button
          className="rounded-md border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
          disabled={data.running || starting}
          onClick={() => {
            setStarting(true);
            client
              .learningRunNow()
              .catch(() => null)
              .then(() => load())
              .finally(() => setStarting(false));
          }}
        >
          {data.running || starting ? <Loader2 className="inline size-3 animate-spin" /> : null} {tr.updateNow}
        </button>
      </div>
      {st.status === "error" && st.error ? (
        <div className="rounded-md border border-dnf p-2 text-xs text-[var(--dnf)]">{st.error}</div>
      ) : null}
      {data.profile ? (
        <div className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border bg-card p-2.5 text-xs">
          {data.profile}
        </div>
      ) : null}
      {data.lessons.length ? (
        <ul className="flex max-h-72 flex-col divide-y overflow-auto rounded-lg border bg-card">
          {data.lessons.map((l) => (
            <li key={l.slug} className="p-2 text-xs">
              <div className="flex items-start gap-2">
                <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[10px]">
                  {KIND_LABEL[l.kind] ?? l.kind}
                </span>
                <button
                  className="min-w-0 flex-1 text-left hover:text-primary"
                  onClick={() => setExpanded(expanded === l.slug ? null : l.slug)}
                >
                  {l.when}
                </button>
                <span className="shrink-0 tabular-nums text-content-faint" title={tr.selected30d}>
                  {l.selected_30d}×
                </span>
                <button
                  className="shrink-0 text-content-faint hover:text-[var(--dnf)]"
                  title={tr.deleteNote}
                  onClick={() => {
                    if (window.confirm(tr.deleteNoteConfirm(l.when))) client.deleteLesson(l.slug).then(load);
                  }}
                >
                  ✕
                </button>
              </div>
              {expanded === l.slug ? (
                <div className="mt-1.5 whitespace-pre-wrap text-muted-foreground">{l.body}</div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {st.summary ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{tr.lastRunDid}</summary>
          <div className="mt-1 whitespace-pre-wrap">{st.summary}</div>
        </details>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-content-secondary">{label}</span>
      {children}
    </div>
  );
}

function SegButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-sm transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "text-content-secondary hover:bg-accent",
      )}
    >
      {children}
    </button>
  );
}

function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtUsd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function CostCenter({ open }: { open: boolean }) {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [month, setMonth] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    client
      .usage(month)
      .then((u) => {
        if (!cancelled) setUsage(u);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, month]);

  if (loading && !usage) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-4 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> {tr.loadingUsage}
      </div>
    );
  }

  if (error || !usage) {
    return (
      <p className="rounded-lg border bg-card px-3 py-4 text-xs text-muted-foreground">
        {tr.usageFailed}
      </p>
    );
  }

  const months = usage.months ?? [usage.month];

  return (
    <div className="flex flex-col gap-3">
      {months.length > 1 ? (
        <select
          className="w-fit rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring"
          value={usage.month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      ) : (
        <div className="text-xs text-muted-foreground">{usage.month}</div>
      )}

      {usage.subscription ? <PlanUsageCard plan={usage.subscription} equivalentUsd={usage.subscription_equivalent_usd} /> : null}

      <div className="grid grid-cols-3 gap-2">
        <StatTile label={tr.cost} value={fmtUsd(usage.estimated_cost_usd)} />
        <StatTile label={tr.totalTokens} value={fmtInt(usage.totals.total_tokens)} />
        <StatTile label={tr.requests} value={fmtInt(usage.totals.requests)} />
      </div>


      {usage.by_model.length > 0 ? (
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-left text-xs">
            <thead className="bg-accent/50 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">{tr.model}</th>
                <th className="px-2.5 py-1.5 text-right font-medium">Tokens</th>
                <th className="px-2.5 py-1.5 text-right font-medium">{tr.fee}</th>
              </tr>
            </thead>
            <tbody>
              {usage.by_model.map((b) => (
                <tr key={`${b.provider}:${b.model}`} className="border-t">
                  <td className="px-2.5 py-1.5">
                    <div className="font-mono">{b.model}</div>
                    <div className="text-[10px] text-content-faint">{b.provider}</div>
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    {fmtInt(b.input_tokens + b.output_tokens)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    {b.provider === "claude_code"
                      ? tr.planEq(fmtUsd(b.subscription_equivalent_usd ?? 0))
                      : fmtUsd(b.estimated_cost_usd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-content-faint">{tr.noUsage}</p>
      )}

      {usage.note ? <p className="text-[10px] text-content-faint">{usage.note}</p> : null}
    </div>
  );
}

/** The claude.ai plan as Claude Code's `/usage` reports it: on a flat-rate
 * plan these limits, not tokens or dollars, are what the work uses up. */
function PlanUsageCard({ plan, equivalentUsd }: { plan: PlanUsage; equivalentUsd?: number }) {
  const extra = plan.extra_usage;
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border bg-card px-3 py-2.5">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="font-medium text-foreground">{tr.planLimits}</span>
        {plan.subscription_type ? (
          <span className="rounded-full border px-2 text-[11px] capitalize text-muted-foreground">
            {plan.subscription_type}
          </span>
        ) : null}
        {plan.fetched_at ? (
          <span className="ml-auto text-[11px] text-content-faint">
            {tr.updated(new Date(plan.fetched_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}
          </span>
        ) : null}
      </div>
      <PlanLimitBars
        limits={plan.limits.map((l) => ({
          kind: l.kind,
          group: l.group,
          percent: l.percent,
          resetsAt: l.resets_at,
          severity: l.severity,
          scopeModel:
            l.scope_model ?? (l.scope as { model?: { display_name?: string } | null } | null | undefined)?.model?.display_name ?? null,
          applies: l.applies,
        }))}
      />
      {extra?.enabled ? (
        <div className="text-[11px] text-muted-foreground">
          {tr.extraUsage}: {extra.used_credits ?? 0}
          {extra.monthly_limit ? ` / ${extra.monthly_limit}` : ""} {extra.currency ?? ""}
        </div>
      ) : null}
      {equivalentUsd ? (
        <div className="text-[11px] text-content-faint">
          {tr.apiEquivalent(fmtUsd(equivalentUsd))}
        </div>
      ) : null}
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-card p-2.5">
      <div className="truncate text-base font-semibold tabular-nums">{value}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}
