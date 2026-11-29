import { useCallback, useEffect, useState } from "react";

export type ThemeId = "system" | "light" | "dark";

const THEME_KEY = "legal-helper-theme";

function prefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

/** Earlier ids: "paper" was light, "ink" (and the older dark themes) dark. */
function initialTheme(): ThemeId {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(THEME_KEY);
  } catch {
    /* storage blocked */
  }
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  if (raw && /ink|dark|nocturne|neon|ocean/i.test(raw)) return "dark";
  if (raw) return "light";
  return "system";
}

function applyTheme(theme: ThemeId) {
  const root = document.documentElement;
  const dark = theme === "dark" || (theme === "system" && prefersDark());
  root.classList.toggle("dark", dark);
  root.dataset.theme = dark ? "dark" : "light";
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(initialTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
      localStorage.removeItem("legal-helper-persona");
    } catch {
      /* ignore */
    }
    delete document.documentElement.dataset.persona;
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  const setTheme = useCallback((t: ThemeId) => setThemeState(t), []);
  return { theme, setTheme };
}
