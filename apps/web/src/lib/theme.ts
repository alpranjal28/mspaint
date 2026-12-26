import { useSyncExternalStore } from "react";
import { LIGHT_QUERY as LIGHT, THEME_KEY as KEY } from "./themeScript";

/**
 * The canvas's theme. Only the canvas and its loading screens have one: the
 * other pages are always paper. Remembered per browser; dark until chosen.
 */
export type ThemeChoice = "dark" | "light" | "system";
export type Theme = "dark" | "light";

const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "system" ? t : "dark";
  } catch {
    return "dark";
  }
}

const resolve = (choice: ThemeChoice): Theme =>
  choice === "system" ? (window.matchMedia(LIGHT).matches ? "light" : "dark") : choice;

/** The theme on show now, from the attribute the CSS variables follow. */
export const currentTheme = (): Theme => (document.documentElement.dataset.board === "light" ? "light" : "dark");

function apply() {
  if (resolve(themeChoice()) === "light") document.documentElement.dataset.board = "light";
  else delete document.documentElement.dataset.board;
  listeners.forEach((l) => l());
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // No storage: nothing to remember it with.
  }
  apply();
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    // The device's setting changed, or another tab picked a theme.
    window.matchMedia(LIGHT).addEventListener("change", apply);
    window.addEventListener("storage", onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.matchMedia(LIGHT).removeEventListener("change", apply);
    window.removeEventListener("storage", onStorage);
  };
}
const onStorage = (e: StorageEvent) => {
  if (e.key === KEY || e.key === null) apply();
};

/** What was picked, and the theme that gives. */
export function useTheme(): { choice: ThemeChoice; theme: Theme } {
  const choice = useSyncExternalStore(subscribe, themeChoice, () => "dark" as const);
  const theme = useSyncExternalStore(subscribe, currentTheme, () => "dark" as const);
  return { choice, theme };
}
