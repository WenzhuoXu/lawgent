/**
 * The interface speaks one language: the one the user picked in Settings, or
 * else the system's (`navigator.languages`; any zh* → Chinese, otherwise
 * English). Answers are not translated — they follow the language the user
 * writes in — and neither are statutes, citations or file names.
 *
 * The locale is read once at load; changing it in Settings reloads the page,
 * so every component, including module-level tables, renders in one pass.
 */

import { en } from "./en";
import { zh } from "./zh";

export type Locale = "zh" | "en";
export type LocalePref = "system" | Locale;
export type Messages = typeof en;

const PREF_KEY = "legal-helper-lang";

export function systemLocale(): Locale {
  const langs = typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : [];
  const first = langs.find((l) => /^(zh|en)\b/i.test(l ?? "")) ?? langs[0] ?? "en";
  return /^zh/i.test(first) ? "zh" : "en";
}

export function localePref(): LocalePref {
  try {
    const v = localStorage.getItem(PREF_KEY);
    if (v === "zh" || v === "en") return v;
  } catch {
    /* storage blocked: follow the system */
  }
  return "system";
}

export function setLocalePref(pref: LocalePref) {
  try {
    if (pref === "system") localStorage.removeItem(PREF_KEY);
    else localStorage.setItem(PREF_KEY, pref);
  } catch {
    /* ignore */
  }
  window.location.reload();
}

const pref = localePref();
export const locale: Locale = pref === "system" ? systemLocale() : pref;

if (typeof document !== "undefined") document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";

/** The current catalogue. Entries are strings or small formatting functions. */
export const t: Messages = locale === "zh" ? (zh as Messages) : en;

/** For the server: the language its UI text (deck progress, front page) uses. */
export const acceptLanguage = locale === "zh" ? "zh-CN,zh;q=0.9" : "en";
