import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { createSignal } from "solid-js";
import { ROLE_DONE } from "../../shared/constants";
import type { Column, Member, Task } from "../../shared/types";

gsap.registerPlugin(Flip);

export const MAX_FLIP_CARDS = 12;
const MOTION_STORAGE_KEY = "kanban:motion";
const REMOTE_EVENT_TTL_MS = 10_000;
const CONSUME_EVENT_TTL_MS = 8_000;
const ACTOR_LIVE_MS = 90_000;

export interface SSEEventMeta {
  project?: string;
  who: string;
  via: string;
  action: string;
  taskId?: string;
  detail?: string;
  t: number;
}

export interface BoardDiff {
  moved: Set<string>;
  reordered: Set<string>;
  created: Set<string>;
  reassigned: Map<string, { from: string; to: string }>;
  progressed: Map<string, "checklist" | "comment" | "plan">;
}

export interface TaskPulse {
  taskId: string;
  label: string;
  actor: string;
  color: string;
  kind: "move" | "create" | "progress" | "handoff" | "done";
}

function readStoredMotion(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(MOTION_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

const [motionEnabled, setMotionSignal] = createSignal<boolean>(readStoredMotion());
const [taskPulses, setTaskPulses] = createSignal<Record<string, TaskPulse>>({});
const [actorPing, setActorPing] = createSignal<Record<string, number>>({});

export function setMotionEnabled(enabled: boolean): void {
  setMotionSignal(enabled);
  try {
    if (typeof localStorage !== "undefined") {
      if (enabled) localStorage.removeItem(MOTION_STORAGE_KEY);
      else localStorage.setItem(MOTION_STORAGE_KEY, "0");
    }
  } catch {
    // ignore storage errors
  }
  if (!enabled) {
    cleanupBoardMotion();
  }
}

export function prefersReducedMotion(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function shouldAnimateBoardUpdate(opts: {
  sameProject: boolean;
  changedCount: number;
  enabled?: boolean;
  reducedMotion?: boolean;
}): boolean {
  const enabled = opts.enabled ?? motionEnabled();
  const reduced = opts.reducedMotion ?? prefersReducedMotion();
  return (
    opts.sameProject &&
    opts.changedCount > 0 &&
    opts.changedCount <= MAX_FLIP_CARDS &&
    enabled &&
    !reduced
  );
}

const recentEventsByTask = new Map<string, { ev: SSEEventMeta; at: number }>();

export function recordRemoteEvent(ev: SSEEventMeta, nowMs = Date.now()): void {
  for (const [id, entry] of recentEventsByTask.entries()) {
    if (nowMs - entry.at > REMOTE_EVENT_TTL_MS) {
      recentEventsByTask.delete(id);
    }
  }
  if (ev.taskId) {
    recentEventsByTask.set(ev.taskId, { ev, at: nowMs });
  }
  if (ev.who) {
    setActorPing((prev) => ({ ...prev, [ev.who]: Math.max(prev[ev.who] ?? 0, ev.t || nowMs) }));
  }
}

export function consumeRemoteEvent(taskId: string, nowMs = Date.now()): SSEEventMeta | undefined {
  const entry = recentEventsByTask.get(taskId);
  if (!entry) return undefined;
  recentEventsByTask.delete(taskId);
  if (nowMs - entry.at > CONSUME_EVENT_TTL_MS) {
    return undefined;
  }
  return entry.ev;
}

export function isActorLive(
  name: string,
  seen: Record<string, number>,
  nowMs = Date.now()
): boolean {
  if (!name) return false;
  const seenAt = seen[name] ?? 0;
  const pingAt = actorPing()[name] ?? 0;
  const latest = Math.max(seenAt, pingAt);
  return latest > 0 && nowMs - latest < ACTOR_LIVE_MS;
}

export function diffBoardTasks(prev: Task[], next: Task[]): BoardDiff {
  const prevById = new Map(prev.map((t) => [t.id, t]));
  const diff: BoardDiff = {
    moved: new Set(),
    reordered: new Set(),
    created: new Set(),
    reassigned: new Map(),
    progressed: new Map(),
  };

  for (const t of next) {
    const old = prevById.get(t.id);
    if (!old) {
      diff.created.add(t.id);
      continue;
    }
    if (old.column !== t.column) {
      diff.moved.add(t.id);
    } else if (old.pos !== t.pos) {
      diff.reordered.add(t.id);
    }

    const oldWho = old.assignee ?? "";
    const newWho = t.assignee ?? "";
    if (oldWho !== newWho) {
      diff.reassigned.set(t.id, { from: oldWho, to: newWho });
    }

    const oldDone = old.checklist.filter((c) => c.done).length;
    const newDone = t.checklist.filter((c) => c.done).length;
    if (newDone > oldDone) {
      diff.progressed.set(t.id, "checklist");
    } else if (t.comments.length > old.comments.length) {
      diff.progressed.set(t.id, "comment");
    } else if ((t.planVersion ?? 0) > (old.planVersion ?? 0)) {
      diff.progressed.set(t.id, "plan");
    }
  }

  return diff;
}

function actorColor(actor: string, members: Member[]): string {
  const m = members.find((x) => x.name === actor);
  return m?.color || "var(--accent)";
}

export function formatTaskPulse(
  task: Task,
  diff: BoardDiff,
  ev: SSEEventMeta | undefined,
  cols: Column[],
  members: Member[]
): TaskPulse | null {
  const actor = ev?.who || task.assignee || "agent";
  const color = actorColor(actor, members);

  if (diff.moved.has(task.id)) {
    const col = cols.find((c) => c.id === task.column);
    if (col?.role === ROLE_DONE) {
      return {
        taskId: task.id,
        label: `${actor} ✓ done`,
        actor,
        color,
        kind: "done",
      };
    }
    return {
      taskId: task.id,
      label: `${actor} → ${col?.name ?? task.column}`,
      actor,
      color,
      kind: "move",
    };
  }

  if (diff.created.has(task.id)) {
    return {
      taskId: task.id,
      label: `${actor} + created`,
      actor,
      color,
      kind: "create",
    };
  }

  const handoff = diff.reassigned.get(task.id);
  if (handoff) {
    return {
      taskId: task.id,
      label: `${handoff.from || "unassigned"} → ${handoff.to || "unassigned"}`,
      actor,
      color,
      kind: "handoff",
    };
  }

  const progress = diff.progressed.get(task.id);
  if (progress === "checklist") {
    const done = task.checklist.filter((c) => c.done).length;
    return {
      taskId: task.id,
      label: `${actor} ✓ ${done}/${task.checklist.length}`,
      actor,
      color,
      kind: "progress",
    };
  }
  if (progress === "comment") {
    return {
      taskId: task.id,
      label: `${actor} 💬 commented`,
      actor,
      color,
      kind: "progress",
    };
  }
  if (progress === "plan") {
    return {
      taskId: task.id,
      label: `${actor} 📄 plan v${task.planVersion ?? 1}`,
      actor,
      color,
      kind: "progress",
    };
  }

  return null;
}

const pulseTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function emitTaskPulse(pulse: TaskPulse, durationMs = 2600): void {
  const prevTimer = pulseTimers.get(pulse.taskId);
  if (prevTimer) clearTimeout(prevTimer);

  setTaskPulses((prev) => ({ ...prev, [pulse.taskId]: pulse }));
  const timer = setTimeout(() => {
    pulseTimers.delete(pulse.taskId);
    setTaskPulses((prev) => {
      if (!(pulse.taskId in prev)) return prev;
      const next = { ...prev };
      delete next[pulse.taskId];
      return next;
    });
  }, durationMs);
  pulseTimers.set(pulse.taskId, timer);
}

let boardEl: HTMLElement | null = null;
let boardCtx: gsap.Context | null = null;
let pendingFrame = 0;

export function registerBoardElement(el: HTMLElement | null): void {
  boardEl = el;
}

export function cleanupBoardMotion(): void {
  if (pendingFrame && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
  }
  boardCtx?.revert();
  boardCtx = null;
  for (const timer of pulseTimers.values()) {
    clearTimeout(timer);
  }
  pulseTimers.clear();
  setTaskPulses({});
}

export function captureBoardFlip(): Flip.FlipState | null {
  if (!boardEl || !boardEl.isConnected || !motionEnabled() || prefersReducedMotion()) {
    return null;
  }
  const cards = boardEl.querySelectorAll(".card[data-flip-id]");
  if (cards.length === 0) return null;
  return Flip.getState(cards, { props: "borderColor" });
}

export function playBoardFlip(
  state: Flip.FlipState | null,
  diff: BoardDiff,
  pulses: TaskPulse[]
): void {
  const container = boardEl;
  if (!container || !container.isConnected || !motionEnabled() || prefersReducedMotion()) {
    return;
  }

  const changedIds = new Set([...diff.moved, ...diff.reordered, ...diff.created]);
  const shouldFlip = shouldAnimateBoardUpdate({
    sameProject: true,
    changedCount: changedIds.size,
  });

  if (pendingFrame && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(pendingFrame);
  }

  const schedule = typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : (cb: () => void) => setTimeout(cb, 0) as unknown as number;

  pendingFrame = schedule(() => {
    pendingFrame = 0;
    if (!container.isConnected || !motionEnabled() || prefersReducedMotion()) return;

    boardCtx?.revert();
    boardCtx = gsap.context(() => {
      if (state && shouldFlip) {
        Flip.from(state, {
          targets: ".card[data-flip-id]",
          absolute: true,
          scale: true,
          simple: true,
          duration: 0.42,
          ease: "power3.out",
          stagger: 0.025,
          onEnter: (els) =>
            gsap.fromTo(
              els,
              { autoAlpha: 0, y: -10, scale: 0.96 },
              {
                autoAlpha: 1,
                y: 0,
                scale: 1,
                duration: 0.32,
                ease: "power2.out",
                stagger: 0.03,
                clearProps: "transform,opacity",
              }
            ),
          onLeave: (els) =>
            gsap.to(els, {
              autoAlpha: 0,
              scale: 0.94,
              duration: 0.2,
              ease: "power2.in",
            }),
        });
      }

      for (const pulse of pulses) {
        const card = container.querySelector<HTMLElement>(
          `.card[data-flip-id="${CSS.escape(pulse.taskId)}"]`
        );
        if (!card) continue;

        gsap.fromTo(
          card,
          { boxShadow: `0 0 0 2px ${pulse.color}, 0 10px 26px rgba(0,0,0,0.28)` },
          {
            boxShadow: "0 0 0 0px transparent",
            duration: 1.1,
            ease: "power2.out",
            clearProps: "boxShadow",
          }
        );

        const pill = card.querySelector<HTMLElement>(".card-pulse");
        if (pill) {
          gsap.fromTo(
            pill,
            { autoAlpha: 0, y: 6, scale: 0.9 },
            {
              autoAlpha: 1,
              y: 0,
              scale: 1,
              duration: 0.24,
              ease: "back.out(1.7)",
              clearProps: "transform,opacity",
            }
          );
        }
      }
    }, container);
  });
}

export function animateFeedItem(el: HTMLElement): void {
  if (!motionEnabled() || prefersReducedMotion()) return;
  gsap.fromTo(
    el,
    { autoAlpha: 0, x: -10 },
    {
      autoAlpha: 1,
      x: 0,
      duration: 0.28,
      ease: "power2.out",
      clearProps: "transform,opacity",
    }
  );
}

export { motionEnabled, taskPulses };
