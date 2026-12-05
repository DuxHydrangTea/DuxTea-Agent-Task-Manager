import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import type { Event } from "../../shared/types";
import { actionLabel, relativeActivityTime, viaLabel } from "../lib/vi";
import { acceptActivityRead, activityCheckpoint, markActivityRead, unreadActivity } from "../state/activity";
import { boardState, loadBoard, memberByName, openTask, projId } from "../state/board";
import { Avatar } from "./Icon";

export function ActivityBubble() {
  const [open, setOpen] = createSignal(false);
  const [visible, setVisible] = createSignal(true);
  const [now, setNow] = createSignal(Date.now());
  const [unreadOnOpen, setUnreadOnOpen] = createSignal<{ after: number; through: number }>();
  const count = () => unreadActivity(projId());
  let root: HTMLDivElement | undefined;
  let launcher: HTMLButtonElement | undefined;
  let heading: HTMLHeadingElement | undefined;

  function close(restoreFocus = true) {
    setOpen(false);
    setUnreadOnOpen(undefined);
    if (restoreFocus) launcher?.focus();
  }

  createEffect(on(projId, () => close(false), { defer: true }));
  createEffect(() => {
    const project = projId();
    if (open() && visible() && project && boardState.project.id === project) {
      markActivityRead(project, boardState.events[0]?.id ?? 0);
    }
  });

  onMount(() => {
    const updateVisibility = () => setVisible(document.visibilityState === "visible");
    const onOutsidePointer = (event: PointerEvent) => {
      if (open() && event.target instanceof Node && !root?.contains(event.target)) close(false);
    };
    const onStorage = (event: StorageEvent) => {
      const project = acceptActivityRead(event);
      if (project && project === projId()) void loadBoard();
    };
    const timer = setInterval(() => { if (open()) setNow(Date.now()); }, 30_000);
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    document.addEventListener("pointerdown", onOutsidePointer);
    window.addEventListener("storage", onStorage);
    onCleanup(() => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", updateVisibility);
      document.removeEventListener("pointerdown", onOutsidePointer);
      window.removeEventListener("storage", onStorage);
    });
  });

  function toggle() {
    if (open()) {
      close();
    } else {
      const project = projId();
      if (boardState.project.id !== project) return;
      const after = activityCheckpoint(project);
      const through = boardState.events[0]?.id ?? 0;
      setUnreadOnOpen(after !== undefined && through > after ? { after, through } : undefined);
      setNow(Date.now());
      setOpen(true);
      queueMicrotask(() => heading?.focus());
    }
  }

  function isNew(id: number): boolean {
    const range = unreadOnOpen();
    return Boolean(range && id > range.after && id <= range.through);
  }

  function showTask(id: string) {
    close(false);
    openTask(id);
    queueMicrotask(() => document.getElementById("task-drawer-title")?.focus());
  }

  const entry = (event: Event) => (
    <>
      <Avatar name={event.who} member={memberByName(event.who)} />
      <span class="activity-entry-body">
        <span><b>{event.who}</b> {actionLabel(event.action)}{" "}
          <Show when={event.taskId}><code>{event.taskId}</code>{" "}</Show>
          {event.detail}
          <Show when={isNew(event.id)}>
            <span class="activity-new" title="Chưa đọc khi mở lịch sử">Mới</span>
          </Show>
        </span>
        <small>{relativeActivityTime(event.t, now())} · qua {viaLabel(event.via)}</small>
      </span>
    </>
  );

  return (
    <Show when={projId()}>
      <div class="activity-floating" ref={root} onKeyDown={(e) => {
        if (e.key === "Escape" && open()) {
          e.stopPropagation();
          close();
        }
      }}>
        <Show when={open()}>
          <aside class="activity-panel" id="activity-panel" aria-labelledby="activity-title">
            <div class="activity-panel-head">
              <h2 id="activity-title" tabIndex={-1} ref={heading}>Hoạt động</h2>
              <button type="button" class="icon-btn" aria-label="Đóng hoạt động" onClick={() => close()}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
            <ul class="activity-list">
              <For each={boardState.events} fallback={<li class="activity-empty">Chưa có hoạt động nào</li>}>
                {(event) => (
                  <li classList={{ "activity-item-unread": isNew(event.id) }}>
                    <Show when={event.taskId && boardState.tasks.some((task) => task.id === event.taskId)}
                      fallback={<div class="activity-entry">{entry(event)}</div>}>
                      <button type="button" class="activity-entry activity-entry-link"
                        onClick={() => showTask(event.taskId!)}>{entry(event)}</button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </aside>
        </Show>
        <button class="activity-launcher" type="button" ref={launcher} onClick={toggle}
          title="Hoạt động" aria-expanded={open()} aria-controls="activity-panel"
          aria-label={count() ? `Hoạt động, ${count()} mục chưa đọc` : "Hoạt động"}>
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H5l1.5-4A8.5 8.5 0 1 1 21 11.5Z" />
            <path d="M9 11.5h6" />
          </svg>
          <Show when={count() > 0}>
            <span class="activity-count" aria-hidden="true">{count() > 99 ? "99+" : count()}</span>
          </Show>
        </button>
      </div>
    </Show>
  );
}
