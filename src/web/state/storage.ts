import { LEGACY_BRAND } from "../../shared/brand";

export function readPreference(key: string): string | null {
  const current = localStorage.getItem(key);
  const previousKey = `${LEGACY_BRAND}:${key.slice("duxtea:".length)}`;
  const previous = localStorage.getItem(previousKey);
  if (previous !== null) {
    if (current === null) localStorage.setItem(key, previous);
    localStorage.removeItem(previousKey);
  }
  return current ?? previous;
}
