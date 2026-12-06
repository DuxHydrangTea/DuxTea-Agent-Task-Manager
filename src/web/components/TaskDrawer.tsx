import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { canMergeTask, colByRole, doneColumn } from "../../shared/constants";
import type { Check, Comment } from "../../shared/types";
import { openConfirm } from "./DialogModal";
import {
  approveAndReload,
  boardState,
  closeTask,
  flush,
  isFinished,
  labelColor,
  later,
  liveSaved,
  mergeAndReload,
  openPlan,
  openTask,
  openTaskId,
  projId,
  saveAndReload,
  subtasksOf,
} from "../state/board";
import { CommentBubble } from "./CommentBubble";
import { MarkdownView } from "./MarkdownView";
import { TaskGitStatusView } from "./TaskGitStatus";
import { TaskAgent } from "./TaskAgent";
import { TaskHandoffPanel } from "./TaskHandoffPanel";
import { planStatusLabel, priorityLabel } from "../lib/vi";
import { animateApproveAction, animateCheckPop, animatePanelIn } from "../state/motion";

export function TaskDrawer() {
  const task = createMemo(() => boardState.tasks.find((t) => t.id === openTaskId()));
  const [titleDraft, setTitleDraft] = createSignal("");
  const [descDraft, setDescDraft] = createSignal("");
  const [editingDesc, setEditingDesc] = createSignal(false);
  const [newCheckText, setNewCheckText] = createSignal("");
  const [newSubTitle, setNewSubTitle] = createSignal("");
  const [newComment, setNewComment] = createSignal("");
  let drawerRef: HTMLElement | undefined;
  let lastOpenedId: string | null = null;

  createEffect(() => {
    const t = task();
    const curId = t?.id ?? null;
    if (t) {
      setTitleDraft(t.title);
      setDescDraft(t.description);
      setEditingDesc(false);
      if (!lastOpenedId) {
        queueMicrotask(() => animatePanelIn(drawerRef, "drawer"));
      }
    }
    lastOpenedId = curId;
  });

  function patchField(id: string, patch: Record<string, unknown>) {
    void saveAndReload("update_task", { id, ...patch });
  }

  function addLabel(labelName: string) {
    const t = task();
    if (!t || !labelName || t.labels.includes(labelName)) return;
    patchField(t.id, { labels: [...t.labels, labelName] });
  }

  function removeLabel(labelName: string) {
    const t = task();
    if (!t) return;
    patchField(t.id, { labels: t.labels.filter((l) => l !== labelName) });
  }

  function toggleCheck(idx: number) {
    const t = task();
    if (!t) return;
    const next: Check[] = t.checklist.map((c, i) => (i === idx ? { ...c, done: !c.done } : c));
    patchField(t.id, { checklist: next });
  }

  function removeCheck(idx: number) {
    const t = task();
    if (!t) return;
    const next = t.checklist.filter((_, i) => i !== idx);
    patchField(t.id, { checklist: next });
  }

  function addCheck() {
    const t = task();
    const text = newCheckText().trim();
    if (!t || !text) return;
    setNewCheckText("");
    patchField(t.id, { checklist: [...t.checklist, { text, done: false }] });
  }

  async function addSubtask() {
    const t = task();
    const title = newSubTitle().trim();
    if (!t || !title) return;
    setNewSubTitle("");
    await saveAndReload("create_task", { title, parent: t.id });
  }

  async function postComment() {
    const t = task();
    const text = newComment().trim();
    if (!t || !text) return;
    setNewComment("");
    await saveAndReload("add_comment", { id: t.id, text });
  }

  async function removeTask() {
    const t = task();
    if (!t) return;
    const ok = await openConfirm({
      title: `Xóa công việc ${t.id}?`,
      message: `Bạn có chắc muốn xóa "${t.title}"?`,
      confirmText: "Xóa",
      danger: true,
    });
    if (!ok) return;
    await saveAndReload("delete_task", { id: t.id });
    closeTask();
  }

  const availableLabels = createMemo(() => {
    const t = task();
    if (!t) return [];
    return boardState.labels.filter((l) => !t.labels.includes(l.name));
  });

  const subs = createMemo(() => {
    const t = task();
    return t ? subtasksOf(t.id) : [];
  });

  const threads = createMemo(() => {
    const t = task();
    if (!t) return [];
    const byParent = new Map<number, Comment[]>();
    const roots: Comment[] = [];
    for (const c of t.comments) {
      if (c.replyTo) {
        const arr = byParent.get(c.replyTo) ?? [];
        arr.push(c);
        byParent.set(c.replyTo, arr);
      } else {
        roots.push(c);
      }
    }
    return roots.map((root) => ({
      root,
      replies: byParent.get(root.id) ?? [],
    }));
  });

  return (
    <>
      <div class={`scrim ${task() ? "show" : ""}`} onClick={() => closeTask()} />
      <aside ref={drawerRef} class={`drawer ${task() ? "open" : ""}`} aria-label="Chi tiết công việc">
        <Show when={task()}>
          {(t) => {
            const doneCount = () => t().checklist.filter((c) => c.done).length;
            const handoffOpen = () => Boolean(t().handoff && t().handoff?.state !== "inactive");
            const handoffAvailable = () => Boolean(t().handoff || (!t().human &&
              t().column === colByRole(boardState.columns, "in_progress")?.id &&
              boardState.members.some((member) => member.agent && member.name === t().assignee)));
            return (
              <>
                <div class="d-top">
                  <span>{t().id}</span>
                  <span class={`live ${liveSaved() ? "show" : ""}`}>Đã lưu</span>
                  <div class="spacer" />
                  <Show when={t().column === colByRole(boardState.columns, "review")?.id}>
                    <button
                      class="btn"
                      type="button"
                      onClick={async (e) => {
                        const doneCol = doneColumn(boardState.columns);
                        if (!doneCol) return;
                        await animateApproveAction(e.currentTarget);
                        void approveAndReload(t().id);
                      }}
                    >
                      Duyệt
                    </button>
                  </Show>
                  <Show when={canMergeTask(boardState.columns, boardState.settings, t())}>
                    <button
                      class="btn-merge"
                      type="button"
                      title="Merge nhánh task vào nhánh gốc"
                      onClick={() => void mergeAndReload(t().id)}
                    >
                      Merge
                    </button>
                  </Show>
                  <button class="icon-btn" type="button" onClick={() => closeTask()} title="Đóng">
                    ✕
                  </button>
                </div>

                <div class="d-body">
                  <div class="d-main">
                    <textarea
                      id="task-drawer-title"
                      class="d-title"
                      rows={2}
                      value={titleDraft()}
                      onInput={(e) => {
                        const val = e.currentTarget.value;
                        setTitleDraft(val);
                        const id = t().id;
                        later(`title:${id}`, () => {
                          if (val.trim()) patchField(id, { title: val });
                        });
                      }}
                      onBlur={() => flush(`title:${t().id}`)}
                    />

                    <Show when={t().parent}>
                      {(pid) => (
                        <div class="d-sub">
                          Công việc con của{" "}
                          <button
                            type="button"
                            class="icon-btn"
                            onClick={() => openTask(pid())}
                          >
                            {pid()}
                          </button>
                        </div>
                      )}
                    </Show>

                    <Show when={handoffAvailable() ? `${projId()}/${t().id}` : undefined} keyed>
                      {(_key) => <TaskHandoffPanel task={t()} />}
                    </Show>
                    <div class="git-box">
                      <div class="git-row">
                        <span class="git-lbl">Nhánh Git</span>
                        <input
                          class="inp git-inp"
                          placeholder="feat/ten-nhanh"
                          readonly={Boolean(t().worktree) || handoffOpen()}
                          value={t().branch ?? ""}
                          onChange={(e) => patchField(t().id, { branch: e.currentTarget.value })}
                        />
                      </div>
                      <Show when={t().worktree}>
                        {(wt) => (
                          <div class="git-row">
                            <span class="git-lbl">Worktree</span>
                            <input class="inp git-inp" readonly value={wt()} />
                          </div>
                        )}
                      </Show>
                      <div class="git-row">
                        <span class="git-lbl">Commit msg</span>
                        <textarea
                          class="inp git-msg"
                          rows={2}
                          placeholder="feat: mô tả nội dung commit..."
                          value={t().commitMessage ?? ""}
                          onChange={(e) => patchField(t().id, { commitMessage: e.currentTarget.value })}
                        />
                      </div>
                      <TaskGitStatusView task={t()} />
                      <Show when={projId() + "/" + t().id} keyed>
                        {(_key) => <TaskAgent task={t()} />}
                      </Show>
                    </div>

                    <div class="d-sec" data-anim-section>
                      <h4>
                        <span>Mô tả</span>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={() => {
                            if (editingDesc()) flush(`desc:${t().id}`);
                            setEditingDesc((v) => !v);
                          }}
                        >
                          {editingDesc() ? "Xem trước" : "Chỉnh sửa"}
                        </button>
                      </h4>

                      <Show
                        when={editingDesc()}
                        fallback={
                          <div class="desc-view" onClick={() => setEditingDesc(true)}>
                            <Show
                              when={descDraft().trim().length > 0}
                              fallback={<span class="ph">Nhấn để thêm mô tả Markdown...</span>}
                            >
                              <MarkdownView text={descDraft()} />
                            </Show>
                          </div>
                        }
                      >
                        <textarea
                          class="d-desc"
                          autofocus
                          placeholder="Thêm chi tiết công việc (hỗ trợ Markdown, code block, sơ đồ ```mermaid)..."
                          value={descDraft()}
                          onInput={(e) => {
                            const val = e.currentTarget.value;
                            setDescDraft(val);
                            const id = t().id;
                            later(`desc:${id}`, () => {
                              patchField(id, { description: val });
                            });
                          }}
                          onBlur={() => {
                            flush(`desc:${t().id}`);
                            setEditingDesc(false);
                          }}
                        />
                      </Show>
                    </div>

                    <div class="d-sec" data-anim-section>
                      <h4>
                        <span>Danh sách kiểm tra</span>
                        <Show when={t().checklist.length > 0}>
                          <span>
                            {doneCount()}/{t().checklist.length}
                          </span>
                          <span class="bar">
                            <span
                              style={{
                                width: `${Math.round((doneCount() / t().checklist.length) * 100)}%`,
                              }}
                            />
                          </span>
                        </Show>
                      </h4>

                      <For each={t().checklist}>
                        {(item, idx) => (
                          <div class={`check ${item.done ? "done" : ""}`}>
                            <input
                              type="checkbox"
                              checked={item.done}
                              onChange={(e) => {
                                animateCheckPop(e.currentTarget);
                                toggleCheck(idx());
                              }}
                            />
                            <span>{item.text}</span>
                            <button
                              type="button"
                              class="icon-btn"
                              onClick={() => removeCheck(idx())}
                              title="Xóa mục"
                            >
                              ✕
                            </button>
                          </div>
                        )}
                      </For>

                      <input
                        class="add-line"
                        placeholder="+ Thêm mục kiểm tra (Enter)"
                        value={newCheckText()}
                        onInput={(e) => setNewCheckText(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCheck();
                          }
                        }}
                      />
                    </div>

                    <Show when={!t().parent}>
                      <div class="d-sec" data-anim-section>
                        <h4>Công việc con ({subs().length})</h4>
                        <div class="subs">
                          <For each={subs()}>
                            {(sub) => (
                              <div
                                class={`sub ${isFinished(sub) ? "fin" : ""}`}
                                onClick={() => openTask(sub.id)}
                              >
                                <span class="sid">{sub.id}</span>
                                <span class="st">{sub.title}</span>
                              </div>
                            )}
                          </For>
                        </div>
                        <input
                          class="add-line"
                          placeholder="+ Thêm công việc con (Enter)"
                          value={newSubTitle()}
                          onInput={(e) => setNewSubTitle(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void addSubtask();
                            }
                          }}
                        />
                      </div>
                    </Show>

                    <div class="d-sec" data-anim-section>
                      <h4>Bình luận ({t().comments.length})</h4>
                      <For each={threads()}>
                        {(th) => (
                          <CommentBubble
                            taskId={t().id}
                            comment={th.root}
                            replies={th.replies}
                          />
                        )}
                      </For>

                      <div class="compose">
                        <textarea
                          placeholder="Viết bình luận (hỗ trợ Markdown & Mermaid)..."
                          value={newComment()}
                          onInput={(e) => setNewComment(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                              e.preventDefault();
                              void postComment();
                            }
                          }}
                        />
                        <div class="row">
                          <small style={{ color: "var(--muted)" }}>Ctrl+Enter để gửi</small>
                          <button type="button" class="btn" onClick={() => void postComment()}>
                            Gửi bình luận
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <aside class="d-side">
                    <div class="props">
                      <div class="prop">
                        <span>Cột</span>
                        <select
                          value={t().column}
                          disabled={handoffOpen()}
                          onChange={(e) =>
                            void saveAndReload("move_task", {
                              id: t().id,
                              column: e.currentTarget.value,
                            })
                          }
                        >
                          <For each={boardState.columns}>
                            {(col) => <option value={col.id}>{col.name}</option>}
                          </For>
                        </select>
                      </div>

                      <div class="prop">
                        <span>Độ ưu tiên</span>
                        <select
                          value={t().priority}
                          onChange={(e) =>
                            patchField(t().id, { priority: e.currentTarget.value })
                          }
                        >
                          <For each={boardState.priorities}>
                            {(p) => <option value={p}>{priorityLabel(p)}</option>}
                          </For>
                        </select>
                      </div>

                      <div class="prop">
                        <span>Phụ trách</span>
                        <select
                          value={t().assignee ?? ""}
                          disabled={handoffOpen()}
                          onChange={(e) =>
                            patchField(t().id, { assignee: e.currentTarget.value })
                          }
                        >
                          <option value="">Chưa giao</option>
                          <For each={boardState.members}>
                            {(m) => (
                              <option value={m.name} disabled={Boolean(t().human && m.agent)}>
                                {m.name}
                                {m.agent ? " (agent)" : ""}
                              </option>
                            )}
                          </For>
                        </select>
                      </div>

                      <div class="prop">
                        <span>Hạn chót</span>
                        <input
                          type="date"
                          value={t().due ?? ""}
                          onChange={(e) => patchField(t().id, { due: e.currentTarget.value })}
                        />
                      </div>

                      <div class="prop">
                        <span>Liên kết</span>
                        <div class="linkrow">
                          <input
                            type="url"
                            placeholder="https://..."
                            value={t().link ?? ""}
                            onChange={(e) => patchField(t().id, { link: e.currentTarget.value })}
                          />
                          <Show when={t().link}>
                            {(href) => (
                              <a href={href()} target="_blank" rel="noopener noreferrer">
                                ↗
                              </a>
                            )}
                          </Show>
                        </div>
                      </div>

                      <div class="prop">
                        <span>Chỉ người dùng</span>
                        <div class="hrow">
                          <input
                            type="checkbox"
                            class="toggle"
                            checked={Boolean(t().human)}
                            disabled={handoffOpen()}
                            onChange={(e) =>
                              void saveAndReload("set_human", {
                                id: t().id,
                                human: e.currentTarget.checked,
                              })
                            }
                          />
                          <small>Agent sẽ bỏ qua thẻ này</small>
                        </div>
                      </div>

                      <Show when={t().plan || t().planStatus}>
                        <div class="prop">
                          <span>Kế hoạch</span>
                          <button
                            type="button"
                            class="ctl"
                            onClick={() => {
                              const id = t().id;
                              closeTask();
                              openPlan(id);
                            }}
                          >
                            v{t().planVersion ?? 1} · {planStatusLabel(t().planStatus ?? "")} ↗
                          </button>
                        </div>
                      </Show>

                      <div class="prop">
                        <span>Nhãn</span>
                        <div class="chips">
                          <For each={t().labels}>
                            {(lbl) => (
                              <span class="tag" style={{ "--lc": labelColor(lbl) }}>
                                {lbl}
                                <button type="button" onClick={() => removeLabel(lbl)}>
                                  ×
                                </button>
                              </span>
                            )}
                          </For>
                          <Show when={availableLabels().length > 0}>
                            <select
                              value=""
                              onChange={(e) => {
                                addLabel(e.currentTarget.value);
                                e.currentTarget.value = "";
                              }}
                            >
                              <option value="">+ nhãn</option>
                              <For each={availableLabels()}>
                                {(lbl) => <option value={lbl.name}>{lbl.name}</option>}
                              </For>
                            </select>
                          </Show>
                        </div>
                      </div>
                    </div>
                  </aside>
                </div>

                <div class="d-foot">
                  <span>Cập nhật {new Date(t().updated).toLocaleString()}</span>
                  <button type="button" class="icon-btn danger" disabled={handoffOpen()} onClick={() => void removeTask()}>
                    Xóa công việc
                  </button>
                </div>
              </>
            );
          }}
        </Show>
      </aside>
    </>
  );
}
