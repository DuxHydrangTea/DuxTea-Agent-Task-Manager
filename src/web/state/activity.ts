import { createStore } from "solid-js/store";
import { LEGACY_PROJECT_ID, PRODUCT_SLUG } from "../../shared/brand";

const keyPrefix = "duxtea:activity-read:";
const checkpoints = new Map<string, number>();
const [unread, setUnread] = createStore<Record<string, number>>({});

function parseCheckpoint(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function unreadActivity(project: string): number {
  return unread[project] ?? 0;
}

export function activityCheckpoint(project: string): number | undefined {
  const cached = checkpoints.get(project);
  if (cached !== undefined) return cached;
  try {
    const key = keyPrefix + project;
    const previousKey = keyPrefix + LEGACY_PROJECT_ID;
    let saved = parseCheckpoint(localStorage.getItem(key));
    if (saved === undefined && project === PRODUCT_SLUG) {
      saved = parseCheckpoint(localStorage.getItem(previousKey));
      if (saved !== undefined) localStorage.setItem(key, String(saved));
    }
    if (saved !== undefined) checkpoints.set(project, saved);
    return saved;
  } catch {
    return undefined;
  }
}

export function markActivityRead(project: string, latest: number): void {
  const id = Math.max(latest, activityCheckpoint(project) ?? 0);
  checkpoints.set(project, id);
  setUnread(project, 0);
  try {
    const key = keyPrefix + project;
    const saved = parseCheckpoint(localStorage.getItem(key));
    if (saved === undefined || id > saved) localStorage.setItem(key, String(id));
  } catch {
    // Keep the in-memory checkpoint when browser storage is unavailable.
  }
}

export function acceptActivityRead(event: StorageEvent): string | undefined {
  if (!event.key?.startsWith(keyPrefix)) return;
  const project = event.key.slice(keyPrefix.length);
  const id = parseCheckpoint(event.newValue);
  if (id === undefined || id <= (checkpoints.get(project) ?? -1)) return;
  checkpoints.set(project, id);
  return project;
}

export function applyActivitySnapshot(
  project: string, latest: number, requestedAfter: number | undefined, count: number,
): boolean {
  const current = activityCheckpoint(project);
  if (current === undefined) {
    markActivityRead(project, latest);
  } else if (latest <= current) {
    setUnread(project, 0);
  } else if (requestedAfter === current) {
    setUnread(project, count);
  } else {
    // The reader advanced while the board request was in flight.
    return false;
  }
  return true;
}
