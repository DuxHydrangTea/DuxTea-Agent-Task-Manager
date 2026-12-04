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

function actionRank(action: string): number {
  const a = action.toLowerCase();
  if (
    a.includes("moved") ||
    a.includes("created") ||
    a.includes("finished") ||
    a.includes("reopened") ||
    a.includes("closed")
  ) {
    return 3;
  }
  if (a.includes("updated") || a.includes("assigned")) {
    return 2;
  }
  return 1;
}

export function recordRemoteEvent(ev: SSEEventMeta, nowMs = Date.now()): void {
  for (const [id, entry] of recentEventsByTask.entries()) {
    if (nowMs - entry.at > REMOTE_EVENT_TTL_MS) {
      recentEventsByTask.delete(id);
    }
  }
  if (ev.taskId) {
    const existing = recentEventsByTask.get(ev.taskId);
    const sameBurst = existing && nowMs - existing.at < 2000;
    if (!sameBurst || actionRank(ev.action) >= actionRank(existing.ev.action)) {
      recentEventsByTask.set(ev.taskId, { ev, at: nowMs });
    }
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
        label: `${actor} ✓ xong`,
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
      label: `${actor} + mới`,
      actor,
      color,
      kind: "create",
    };
  }

  const handoff = diff.reassigned.get(task.id);
  if (handoff) {
    return {
      taskId: task.id,
      label: `${handoff.from || "chưa giao"} → ${handoff.to || "chưa giao"}`,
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
      label: `${actor} 💬 đã bình luận`,
      actor,
      color,
      kind: "progress",
    };
  }
  if (progress === "plan") {
    return {
      taskId: task.id,
      label: `${actor} 📄 kế hoạch v${task.planVersion ?? 1}`,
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

export interface BoardFlipSnapshot {
  flipState: Flip.FlipState;
  rects: Map<string, DOMRect>;
}

let boardEl: HTMLElement | null = null;
let boardCtx: gsap.Context | null = null;
let entranceCtx: gsap.Context | null = null;
let scheduledFlush = false;
const activeFlights: Array<{ clone: HTMLElement; target: HTMLElement }> = [];

function cleanupFlyingClones(): void {
  while (activeFlights.length > 0) {
    const { clone, target } = activeFlights.pop()!;
    clone.remove();
    if (target.isConnected) {
      target.style.visibility = "";
    }
  }
}

export function registerBoardElement(el: HTMLElement | null): void {
  boardEl = el;
}

export function getBoardElement(): HTMLElement | null {
  return boardEl;
}

export function cleanupBoardMotion(): void {
  scheduledFlush = false;
  cleanupFlyingClones();
  boardCtx?.revert();
  boardCtx = null;
  entranceCtx?.revert();
  entranceCtx = null;
  for (const timer of pulseTimers.values()) {
    clearTimeout(timer);
  }
  pulseTimers.clear();
  setTaskPulses({});
}

export function captureBoardFlip(): BoardFlipSnapshot | null {
  if (!boardEl || !boardEl.isConnected || !motionEnabled() || prefersReducedMotion()) {
    return null;
  }
  const cards = boardEl.querySelectorAll<HTMLElement>(".card[data-flip-id]");
  if (cards.length === 0) return null;
  const rects = new Map<string, DOMRect>();
  for (const card of cards) {
    const id = card.getAttribute("data-flip-id");
    if (id) rects.set(id, card.getBoundingClientRect());
  }
  return {
    flipState: Flip.getState(cards, { props: "borderColor" }),
    rects,
  };
}

function playLandingHighlight(card: HTMLElement, pulse: TaskPulse): void {
  gsap.fromTo(
    card,
    { scale: 1.03, boxShadow: `6px 6px 0 ${pulse.color}` },
    {
      scale: 1,
      boxShadow: "3px 3px 0 var(--shadow-ink)",
      duration: 0.45,
      ease: "back.out(1.8)",
      clearProps: "transform,boxShadow",
    }
  );

  const pill = card.querySelector<HTMLElement>(".card-pulse");
  if (pill) {
    gsap.fromTo(
      pill,
      { autoAlpha: 0, y: 8, scale: 0.88 },
      {
        autoAlpha: 1,
        y: 0,
        scale: 1,
        duration: 0.24,
        ease: "back.out(1.9)",
        clearProps: "transform,opacity",
      }
    );
  }
}

export function playBoardFlip(
  snapshot: BoardFlipSnapshot | null,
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

  scheduledFlush = true;
  queueMicrotask(() => {
    if (!scheduledFlush) return;
    scheduledFlush = false;
    if (!container.isConnected || !motionEnabled() || prefersReducedMotion()) return;

    cleanupFlyingClones();
    boardCtx?.revert();

    boardCtx = gsap.context(() => {
      const pulseByTask = new Map(pulses.map((p) => [p.taskId, p]));
      const flyingIds = new Set<string>();

      if (snapshot && shouldFlip) {
        for (const id of diff.moved) {
          const fromRect = snapshot.rects.get(id);
          const targetCard = container.querySelector<HTMLElement>(
            `.card[data-flip-id="${CSS.escape(id)}"]`
          );
          if (!fromRect || !targetCard || typeof document === "undefined") continue;

          const toRect = targetCard.getBoundingClientRect();
          const dx = toRect.left - fromRect.left;
          const dy = toRect.top - fromRect.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;

          const pulse = pulseByTask.get(id);
          const color = pulse?.color || "var(--accent)";
          const tilt = Math.max(-3.5, Math.min(3.5, dx * 0.01));

          const clone = targetCard.cloneNode(true) as HTMLElement;
          clone.removeAttribute("data-flip-id");
          clone.removeAttribute("data-task-id");
          clone.style.position = "fixed";
          clone.style.left = `${fromRect.left}px`;
          clone.style.top = `${fromRect.top}px`;
          clone.style.width = `${fromRect.width}px`;
          clone.style.height = `${fromRect.height}px`;
          clone.style.margin = "0";
          clone.style.zIndex = "9999";
          clone.style.pointerEvents = "none";
          clone.style.borderColor = color;
          clone.style.willChange = "transform";

          document.body.appendChild(clone);
          targetCard.style.visibility = "hidden";
          const flightEntry = { clone, target: targetCard };
          activeFlights.push(flightEntry);
          flyingIds.add(id);

          const tl = gsap.timeline({
            onComplete: () => {
              clone.remove();
              const idx = activeFlights.indexOf(flightEntry);
              if (idx >= 0) activeFlights.splice(idx, 1);
              if (targetCard.isConnected) {
                targetCard.style.visibility = "";
                if (pulse) playLandingHighlight(targetCard, pulse);
              }
            },
          });

          tl.to(clone, { x: dx, y: dy, duration: 0.44, ease: "power3.inOut" }, 0)
            .to(
              clone,
              {
                scale: 1.04,
                rotation: tilt,
                boxShadow: `10px 10px 0 var(--shadow-ink), 0 0 0 2px ${color}`,
                duration: 0.18,
                ease: "power2.out",
              },
              0
            )
            .to(
              clone,
              {
                scale: 1,
                rotation: 0,
                boxShadow: `3px 3px 0 var(--shadow-ink), 0 0 0 2px ${color}`,
                duration: 0.26,
                ease: "back.out(1.8)",
              },
              0.18
            );
        }

        const otherCards = Array.from(
          container.querySelectorAll<HTMLElement>(".card[data-flip-id]")
        ).filter((el) => !flyingIds.has(el.getAttribute("data-flip-id") || ""));

        if (otherCards.length > 0) {
          Flip.from(snapshot.flipState, {
            targets: otherCards,
            absolute: false,
            scale: true,
            simple: true,
            duration: 0.34,
            ease: "power3.out",
            stagger: 0.02,
            onEnter: (els) =>
              gsap.fromTo(
                els,
                { autoAlpha: 0, y: -10, scale: 0.96 },
                {
                  autoAlpha: 1,
                  y: 0,
                  scale: 1,
                  duration: 0.28,
                  ease: "back.out(1.4)",
                  stagger: 0.03,
                  clearProps: "transform,opacity",
                }
              ),
            onLeave: (els) =>
              gsap.to(els, {
                autoAlpha: 0,
                scale: 0.94,
                duration: 0.18,
                ease: "power2.in",
              }),
          });
        }
      }

      for (const pulse of pulses) {
        if (flyingIds.has(pulse.taskId)) continue;
        const card = container.querySelector<HTMLElement>(
          `.card[data-flip-id="${CSS.escape(pulse.taskId)}"]`
        );
        if (card) playLandingHighlight(card, pulse);
      }
    }, container);
  });
}

export function animateBoardEntrance(container: HTMLElement | null): void {
  if (!container || !container.isConnected || !motionEnabled() || prefersReducedMotion()) {
    return;
  }
  entranceCtx?.revert();
  entranceCtx = gsap.context(() => {
    const cols = container.querySelectorAll<HTMLElement>(".column");
    if (cols.length === 0) return;
    gsap.fromTo(
      cols,
      { autoAlpha: 0, y: 16 },
      {
        autoAlpha: 1,
        y: 0,
        duration: 0.32,
        stagger: 0.045,
        ease: "power3.out",
        clearProps: "transform,opacity",
      }
    );
  }, container);
}

export function captureFilterFlip(container: HTMLElement | null): Flip.FlipState | null {
  if (!container || !container.isConnected || !motionEnabled() || prefersReducedMotion()) {
    return null;
  }
  const cards = container.querySelectorAll<HTMLElement>(".card[data-flip-id]");
  if (cards.length === 0 || cards.length > MAX_FLIP_CARDS * 3) return null;
  return Flip.getState(cards);
}

export function playFilterFlip(container: HTMLElement | null, state: Flip.FlipState | null): void {
  if (
    !container ||
    !container.isConnected ||
    !state ||
    !motionEnabled() ||
    prefersReducedMotion()
  ) {
    return;
  }
  const cards = container.querySelectorAll<HTMLElement>(".card[data-flip-id]");
  if (cards.length === 0) return;
  Flip.from(state, {
    targets: cards,
    duration: 0.28,
    ease: "power3.out",
    stagger: 0.015,
    simple: true,
    onEnter: (els) =>
      gsap.fromTo(
        els,
        { autoAlpha: 0, y: 8, scale: 0.96 },
        {
          autoAlpha: 1,
          y: 0,
          scale: 1,
          duration: 0.24,
          ease: "power2.out",
          clearProps: "transform,opacity",
        }
      ),
  });
}

export function animatePanelIn(
  el: HTMLElement | null | undefined,
  kind: "drawer" | "palette" | "modal"
): void {
  if (!el || !el.isConnected || !motionEnabled() || prefersReducedMotion()) return;
  if (kind === "drawer") {
    gsap.fromTo(
      el,
      { x: 36, autoAlpha: 0.4 },
      {
        x: 0,
        autoAlpha: 1,
        duration: 0.28,
        ease: "power4.out",
        clearProps: "transform,opacity",
      }
    );
    const sections = el.querySelectorAll<HTMLElement>("[data-anim-section]");
    if (sections.length > 0) {
      gsap.fromTo(
        sections,
        { y: 10, autoAlpha: 0 },
        {
          y: 0,
          autoAlpha: 1,
          duration: 0.24,
          stagger: 0.025,
          ease: "power2.out",
          clearProps: "transform,opacity",
        }
      );
    }
    return;
  }

  gsap.fromTo(
    el,
    { y: -12, scale: 0.96, autoAlpha: 0 },
    {
      y: 0,
      scale: 1,
      autoAlpha: 1,
      duration: 0.22,
      ease: "back.out(1.4)",
      clearProps: "transform,opacity",
    }
  );
}

export function animateCheckPop(el: HTMLElement | null | undefined): void {
  if (!el || !el.isConnected || !motionEnabled() || prefersReducedMotion()) return;
  gsap.fromTo(
    el,
    { scale: 1 },
    {
      scale: 1.24,
      duration: 0.11,
      yoyo: true,
      repeat: 1,
      ease: "back.out(3)",
      clearProps: "transform",
    }
  );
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

export function animateApproveAction(btn: HTMLElement | null | undefined): Promise<void> {
  if (!btn || !motionEnabled() || prefersReducedMotion()) {
    return Promise.resolve();
  }
  const card = btn.closest(".card") as HTMLElement | null;
  return new Promise((resolve) => {
    const tl = gsap.timeline({
      onComplete: () => {
        gsap.set(btn, { clearProps: "transform,boxShadow" });
        if (card) gsap.set(card, { clearProps: "transform,boxShadow" });
        resolve();
      },
    });
    tl.to(btn, {
      scale: 0.92,
      duration: 0.08,
      ease: "power2.in",
    }).to(btn, {
      scale: 1.04,
      boxShadow: "0 0 0 4px rgba(22, 163, 74, 0.28)",
      duration: 0.16,
      ease: "back.out(2.5)",
    });
    if (card) {
      tl.to(
        card,
        {
          y: -4,
          scale: 1.015,
          boxShadow: "0 12px 26px rgba(22, 163, 74, 0.22)",
          duration: 0.22,
          ease: "power2.out",
        },
        0.06
      );
    }
  });
}

export { motionEnabled, taskPulses };
