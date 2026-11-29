import { locale } from "@/i18n";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Human-readable wall-clock: "820ms" · "42s" · "2m 10s" (matches gold FIG2). */
export function formatDuration(ms?: number): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
  const zh = locale === "zh";
  if (ms < 1000) return zh ? "不到 1 秒" : `${Math.round(ms)}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return zh ? `${totalSec} 秒` : `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (zh) return sec ? `${min} 分 ${sec} 秒` : `${min} 分钟`;
  return sec ? `${min}m ${sec}s` : `${min}m`;
}

/** A model id as people say it: "claude-opus-5-5" → "Opus 5.5", "gpt-6.1-sol" → "GPT-6.1 sol". */
export function modelName(id?: string | null): string {
  if (!id) return "";
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?/);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  const g = id.match(/^gpt-([\d.]+)-?([a-z]*)/);
  if (g) return `GPT-${g[1]}${g[2] ? ` ${g[2]}` : ""}`;
  return id;
}
