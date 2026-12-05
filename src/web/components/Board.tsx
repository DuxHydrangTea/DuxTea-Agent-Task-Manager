import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { ROLE_CLOSED, doneColumn } from "../../shared/constants";
import type { Task } from "../../shared/types";
import {
  PRIO_COLOR,
  PRIO_ORDER,
  approveAndReload,
  boardState,
  filterText,
  filterWho,
  isArchived,
  isFinished,
  isTopLevel,
  labelColor,
  memberByName,
  mergeAndReload,
  openTask,
  openTaskId,
  projId,
  saveAndReload,
  sortMode,
  subtasksOf,
} from "../state/board";
import {
  animateApproveAction,
  animateBoardEntrance,
  cleanupBoardMotion,
  emitTaskPulse,
  isActorLive,
  registerBoardElement,
  taskPulses,
} from "../state/motion";
import { Avatar } from "./Icon";
import { priorityLabel } from "../lib/vi";
import { TaskGitStatusView } from "./TaskGitStatus";
import { handoffLabels } from "./TaskHandoffPanel";

export function Board() {
  const [dragId, setDragId] = createSignal<string | null>(null);
  const [overCol, setOverCol] = createSignal<string | null>(null);
  const [quickCol, setQuickCol] = createSignal<string | null>(null);
  const [quickTitle, setQuickTitle] = createSignal("");

  const closedColIds = createMemo(
    () => new Set(boardState.columns.filter((c) => c.role === ROLE_CLOSED).map((c) => c.id))
  );

  function sortTasks(list: Task[]): Task[] {
    const arr = [...list];
    const mode = sortMode();
    if (mode === "manual") return arr.sort((a, b) => a.pos - b.pos);
    if (mode === "priority") {
      return arr.sort(
        (a, b) => (PRIO_ORDER[a.priority] ?? 9) - (PRIO_ORDER[b.priority] ?? 9) || a.pos - b.pos
      );
    }
    if (mode === "created") return arr.sort((a, b) => b.created - a.created);
    return arr.sort((a, b) => b.updated - a.updated);
  }

  function columnTasks(colId: string): Task[] {
    const q = filterText().trim().toLowerCase();
    const who = filterWho();
    const visible = boardState.tasks.filter((t) => {
      if (t.column !== colId || !isTopLevel(t) || isArchived(t)) return false;
      if (who === "__none" && t.assignee) return false;
      if (who && who !== "__none" && t.assignee !== who) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.description} ${t.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortTasks(visible);
  }

  async function onDropColumn(colId: string, beforeId?: string) {
    const id = dragId();
    setDragId(null);
    setOverCol(null);
    if (!id || id === beforeId) return;
    await saveAndReload("move_task", {
      id,
      column: colId,
      ...(beforeId ? { before: beforeId } : {}),
    });
  }

  async function submitQuick(colId: string) {
    const title = quickTitle().trim();
    setQuickCol(null);
    setQuickTitle("");
    if (!title) return;
    await saveAndReload("create_task", { title, column: colId });
  }

  let boardRef: HTMLDivElement | undefined;
  let lastEnteredProj = "";

  createEffect(() => {
    const pid = projId();
    const colCount = boardState.columns.length;
    if (!pid || colCount === 0 || pid === lastEnteredProj) return;
    lastEnteredProj = pid;
    queueMicrotask(() => animateBoardEntrance(boardRef ?? null));
  });

  onCleanup(() => {
    registerBoardElement(null);
    cleanupBoardMotion();
  });

  return (
    <div
      class="board"
      ref={(el) => {
        boardRef = el;
        registerBoardElement(el);
      }}
    >
      <For each={boardState.columns}>
        {(col) => {
          const tasks = () => columnTasks(col.id);
          const overWip = () => Boolean(col.wip && col.wip > 0 && tasks().length > col.wip);

          return (
            <section class="column" style={{ "--col-color": col.color }}>
              <div class="col-head">
                <span class="swatch" style={{ background: col.color }} />
                <span>{col.name}</span>
                <span class="count">{tasks().length}</span>
                <Show when={col.wip && col.wip > 0}>
                  <span class={`wip ${overWip() ? "over" : ""}`}>
                    WIP {tasks().length}/{col.wip}
                  </span>
                </Show>
              </div>

              <div
                class={`cards ${overCol() === col.id ? "over" : ""}`}
                onDragOver={(e) => {
                  if (!dragId()) return;
                  e.preventDefault();
                  setOverCol(col.id);
                }}
                onDragLeave={() => {
                  if (overCol() === col.id) setOverCol(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void onDropColumn(col.id);
                }}
              >
                <Show
                  when={tasks().length > 0}
                  fallback={<div class="empty">Chưa có công việc</div>}
                >
                  <For each={tasks()}>
                    {(t) => {
                      const subs = () => subtasksOf(t.id);
                      const doneChecks = () => t.checklist.filter((c) => c.done).length;
                      const assignee = () => memberByName(t.assignee);
                      const isClosed = () => closedColIds().has(t.column);
                      const pulse = () => taskPulses()[t.id];

                      return (
                        <article
                          class={`card ${openTaskId() === t.id ? "sel" : ""} ${
                            dragId() === t.id ? "dragging" : ""
                          } ${isClosed() ? "closed" : ""}`}
                          data-flip-id={t.id}
                          data-task-id={t.id}
                          draggable={!t.handoff || t.handoff.state === "inactive"}
                          onDragStart={() => setDragId(t.id)}
                          onDragEnd={() => {
                            setDragId(null);
                            setOverCol(null);
                          }}
                          onDragOver={(e) => {
                            if (!dragId() || dragId() === t.id) return;
                            e.preventDefault();
                            setOverCol(col.id);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void onDropColumn(col.id, t.id);
                          }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest("button, a")) return;
                            openTask(t.id);
                          }}
                        >
                          <Show when={pulse()}>
                            {(p) => (
                              <div class="card-pulse" style={{ "--pc": p().color }}>
                                {p().label}
                              </div>
                            )}
                          </Show>

                          <div class="id">
                            <span>{t.id}</span>
                            <Show when={t.human}>
                              <span class="human" title="Chỉ dành cho người dùng">
                                Chỉ người dùng
                              </span>
                            </Show>
                          </div>

                          <button type="button" class="title task-title-button" onClick={() => openTask(t.id)}>{t.title}</button>
                          <Show when={t.handoff?.state === "pending" || t.handoff?.state === "ready"}>
                            <span class="task-handoff-label">{handoffLabels[t.handoff!.state]}</span>
                          </Show>
                          <Show when={t.branch || t.merged}>
                            <TaskGitStatusView task={t} compact />
                          </Show>

                          <Show when={subs().length > 0}>
                            <div class="subs">
                              <For each={subs()}>
                                {(sub) => (
                                  <div
                                    class={`sub ${isFinished(sub) ? "fin" : ""}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openTask(sub.id);
                                    }}
                                  >
                                    <span class="sid">{sub.id}</span>
                                    <span class="st">{sub.title}</span>
                                  </div>
                                )}
                              </For>
                            </div>
                          </Show>

                          <div class="meta">
                            <span class="prio">
                              <i style={{ background: PRIO_COLOR[t.priority] ?? "var(--p-med)" }} />
                              {priorityLabel(t.priority)}
                            </span>

                            <For each={t.labels}>
                              {(lbl) => (
                                <span class="tag" style={{ "--lc": labelColor(lbl) }}>
                                  {lbl}
                                </span>
                              )}
                            </For>
                          </div>

                          <Show
                            when={
                              t.checklist.length > 0 ||
                              subs().length > 0 ||
                              t.assignee ||
                              col.id === "review" ||
                              col.role === "review" ||
                              (boardState.settings.allowMergeToBase &&
                                !t.merged &&
                                (col.id === doneColumn(boardState.columns)?.id || col.role === "done"))
                            }
                          >
                            <div class="c-foot">
                              <div class="c-stats">
                                <Show when={t.checklist.length > 0}>
                                  <span class="c-stat">
                                    ✓ {doneChecks()}/{t.checklist.length}
                                  </span>
                                </Show>

                                <Show when={subs().length > 0}>
                                  <span class="subcount">↳ {subs().length}</span>
                                </Show>
                              </div>

                              <div class="c-right">
                                <Show when={t.assignee}>
                                  {(name) => (
                                    <span
                                      class={`av-wrap ${
                                        assignee()?.agent && isActorLive(name(), boardState.seen)
                                          ? "live"
                                          : ""
                                      }`}
                                      style={{ "--ac": assignee()?.color || "var(--accent)" }}
                                    >
                                      <Avatar name={name()} member={assignee()} />
                                    </span>
                                  )}
                                </Show>
                                <Show when={col.id === "review" || col.role === "review"}>
                                  <button
                                    type="button"
                                    class="btn-approve"
                                    title="Duyệt và chuyển sang Hoàn thành"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={async (e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const doneCol = doneColumn(boardState.columns);
                                      if (!doneCol) return;
                                      const btn = e.currentTarget;
                                      await animateApproveAction(btn);
                                      emitTaskPulse({
                                        taskId: t.id,
                                        actor: boardState.settings.me || "me",
                                        label: "Đã duyệt",
                                        color: "#16a34a",
                                        kind: "move",
                                      });
                                      void approveAndReload(t.id);
                                    }}
                                  >
                                    Duyệt
                                  </button>
                                </Show>
                                <Show
                                  when={
                                    boardState.settings.allowMergeToBase &&
                                    !t.merged &&
                                    (col.id === doneColumn(boardState.columns)?.id || col.role === "done")
                                  }
                                >
                                  <button
                                    type="button"
                                    class="btn-merge"
                                    title="Merge nhánh task vào nhánh gốc"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      void mergeAndReload(t.id);
                                    }}
                                  >
                                    Merge
                                  </button>
                                </Show>
                              </div>
                            </div>
                          </Show>

                          <Show when={t.checklist.length > 0}>
                            <div class="progress">
                              <span
                                style={{
                                  width: `${Math.round((doneChecks() / t.checklist.length) * 100)}%`,
                                }}
                              />
                            </div>
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </Show>
              </div>

              <div class="quick">
                <Show
                  when={quickCol() === col.id}
                  fallback={
                    <button
                      type="button"
                      onClick={() => {
                        setQuickCol(col.id);
                        setQuickTitle("");
                      }}
                    >
                      + Thêm thẻ
                    </button>
                  }
                >
                  <input
                    autofocus
                    placeholder="Tiêu đề công việc (Enter để lưu)"
                    value={quickTitle()}
                    onInput={(e) => setQuickTitle(e.currentTarget.value)}
                    onBlur={() => void submitQuick(col.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submitQuick(col.id);
                      if (e.key === "Escape") {
                        setQuickCol(null);
                        setQuickTitle("");
                      }
                    }}
                  />
                </Show>
              </div>
            </section>
          );
        }}
      </For>
    </div>
  );
}
