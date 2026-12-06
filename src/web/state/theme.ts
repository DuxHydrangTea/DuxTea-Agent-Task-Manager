import { createSignal } from "solid-js";
import { readPreference } from "./storage";

export type ThemeMode = "system" | "light" | "dark";

const [themeMode, setThemeMode] = createSignal<ThemeMode>(readTheme());
const [accentColor, setAccentColor] = createSignal<string>(readAccent());
const preference = typeof window === "undefined" ? undefined : window.matchMedia("(prefers-color-scheme: dark)");
const [systemDark, setSystemDark] = createSignal(preference?.matches ?? false);
preference?.addEventListener("change", (event) => setSystemDark(event.matches));

export function resolvedTheme(): "light" | "dark" {
  const mode = themeMode();
  return mode === "system" ? (systemDark() ? "dark" : "light") : mode;
}

function readTheme(): ThemeMode {
  try {
    const val = readPreference("duxtea:theme");
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {
    // ignore storage errors
  }
  return "system";
}

function readAccent(): string {
  try {
    return readPreference("duxtea:accent") ?? "";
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
    if (mode === "system") localStorage.removeItem("duxtea:theme");
    else localStorage.setItem("duxtea:theme", mode);
  } catch {
    // ignore
  }
  applyAppearance(mode, accentColor());
}

export function setAccent(color: string) {
  setAccentColor(color);
  try {
    if (!color) localStorage.removeItem("duxtea:accent");
    else localStorage.setItem("duxtea:accent", color);
  } catch {
    // ignore
  }
  applyAppearance(themeMode(), color);
}

export { accentColor, themeMode };
