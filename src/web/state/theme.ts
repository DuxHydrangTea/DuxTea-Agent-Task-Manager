import { createSignal } from "solid-js";

export type ThemeMode = "system" | "light" | "dark";

const [themeMode, setThemeMode] = createSignal<ThemeMode>(readTheme());
const [accentColor, setAccentColor] = createSignal<string>(readAccent());

function readTheme(): ThemeMode {
  try {
    const val = localStorage.getItem("kanban:theme");
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {
    // ignore storage errors
  }
  return "system";
}

function readAccent(): string {
  try {
    return localStorage.getItem("kanban:accent") ?? "";
  } catch {
    return "";
  }
}

export function applyAppearance(theme = themeMode(), accent = accentColor()) {
  const root = document.documentElement;
  if (theme === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = theme;
  }

  if (accent) {
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-soft", `color-mix(in srgb, ${accent} 18%, transparent)`);
    root.style.setProperty("--drop", `color-mix(in srgb, ${accent} 12%, transparent)`);
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-soft");
    root.style.removeProperty("--drop");
  }
}

export function setTheme(mode: ThemeMode) {
  setThemeMode(mode);
  try {
    if (mode === "system") localStorage.removeItem("kanban:theme");
    else localStorage.setItem("kanban:theme", mode);
  } catch {
    // ignore
  }
  applyAppearance(mode, accentColor());
}

export function setAccent(color: string) {
  setAccentColor(color);
  try {
    if (!color) localStorage.removeItem("kanban:accent");
    else localStorage.setItem("kanban:accent", color);
  } catch {
    // ignore
  }
  applyAppearance(themeMode(), color);
}

export { accentColor, themeMode };
