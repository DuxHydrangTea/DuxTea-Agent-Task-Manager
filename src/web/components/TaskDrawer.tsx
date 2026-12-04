import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { Check, Comment } from "../../shared/types";
import {
  boardState,
  closeTask,
  flush,
  isFinished,
  labelColor,
  later,
  liveSaved,
  openPlan,
  openTask,
  openTaskId,
  saveAndReload,
  subtasksOf,
} from "../state/board";
import { CommentBubble } from "./CommentBubble";
import { MarkdownView } from "./MarkdownView";

export function TaskDrawer() {
  const task = createMemo(() => boardState.tasks.find((t) => t.id === openTaskId()));
  const [titleDraft, setTitleDraft] = createSignal("");
  const [descDraft, setDescDraft] = createSignal("");
  const [editingDesc, setEditingDesc] = createSignal(false);
  const [newCheckText, setNewCheckText] = createSignal("");
  const [newSubTitle, setNewSubTitle] = createSignal("");
  const [newComment, setNewComment] = createSignal("");

  createEffect(() => {
    const t = task();
    if (t) {
      setTitleDraft(t.title);
      setDescDraft(t.description);
      setEditingDesc(false);
    }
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
    if (!confirm(`Delete ${t.id} "${t.title}"?`)) return;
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
      <aside class={`drawer ${task() ? "open" : ""}`} aria-label="Task details">
        <Show when={task()}>
          {(t) => {
            const doneCount = () => t().checklist.filter((c) => c.done).length;
            return (
              <>
                <div class="d-top">
                  <span>{t().id}</span>
                  <span class={`live ${liveSaved() ? "show" : ""}`}>Saved</span>
                  <div class="spacer" />
                  <button class="icon-btn" type="button" onClick={() => closeTask()} title="Close">
                    ✕
                  </button>
                </div>

                <div class="d-body">
                  <div class="d-main">
                    <textarea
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
                          Sub-task of{" "}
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

                    <div class="d-sec">
                      <h4>
                        <span>Description</span>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={() => {
                            if (editingDesc()) flush(`desc:${t().id}`);
                            setEditingDesc((v) => !v);
                          }}
                        >
                          {editingDesc() ? "Preview" : "Edit"}
                        </button>
                      </h4>

                      <Show
                        when={editingDesc()}
                        fallback={
                          <div class="desc-view" onClick={() => setEditingDesc(true)}>
                            <Show
                              when={descDraft().trim().length > 0}
                              fallback={<span class="ph">Click to add Markdown description...</span>}
                            >
                              <MarkdownView text={descDraft()} />
                            </Show>
                          </div>
                        }
                      >
                        <textarea
                          class="d-desc"
                          autofocus
                          placeholder="Add task details (GFM Markdown, code blocks, ```mermaid diagrams)..."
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

                    <div class="d-sec">
                      <h4>
                        <span>Checklist</span>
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
                              onChange={() => toggleCheck(idx())}
                            />
                            <span>{item.text}</span>
                            <button
                              type="button"
                              class="icon-btn"
                              onClick={() => removeCheck(idx())}
                              title="Remove item"
                            >
                              ✕
                            </button>
                          </div>
                        )}
                      </For>

                      <input
                        class="add-line"
                        placeholder="+ Add checklist item (Enter)"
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
                      <div class="d-sec">
                        <h4>Sub-tasks ({subs().length})</h4>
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
                          placeholder="+ Add sub-task (Enter)"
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

                    <div class="d-sec">
                      <h4>Comments ({t().comments.length})</h4>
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
                          placeholder="Add a comment (Markdown & Mermaid supported)..."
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
                          <small style={{ color: "var(--muted)" }}>Ctrl+Enter to send</small>
                          <button type="button" class="btn" onClick={() => void postComment()}>
                            Comment
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <aside class="d-side">
                    <div class="props">
                      <div class="prop">
                        <span>Column</span>
                        <select
                          value={t().column}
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
                        <span>Priority</span>
                        <select
                          value={t().priority}
                          onChange={(e) =>
                            patchField(t().id, { priority: e.currentTarget.value })
                          }
                        >
                          <For each={boardState.priorities}>
                            {(p) => <option value={p}>{p}</option>}
                          </For>
                        </select>
                      </div>

                      <div class="prop">
                        <span>Assignee</span>
                        <select
                          value={t().assignee ?? ""}
                          onChange={(e) =>
                            patchField(t().id, { assignee: e.currentTarget.value })
                          }
                        >
                          <option value="">Unassigned</option>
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
                        <span>Due date</span>
                        <input
                          type="date"
                          value={t().due ?? ""}
                          onChange={(e) => patchField(t().id, { due: e.currentTarget.value })}
                        />
                      </div>

                      <div class="prop">
                        <span>Link</span>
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
                        <span>Human only</span>
                        <div class="hrow">
                          <input
                            type="checkbox"
                            class="toggle"
                            checked={Boolean(t().human)}
                            onChange={(e) =>
                              void saveAndReload("set_human", {
                                id: t().id,
                                human: e.currentTarget.checked,
                              })
                            }
                          />
                          <small>Agents skip this task</small>
                        </div>
                      </div>

                      <Show when={t().plan || t().planStatus}>
                        <div class="prop">
                          <span>Plan</span>
                          <button
                            type="button"
                            class="ctl"
                            onClick={() => {
                              const id = t().id;
                              closeTask();
                              openPlan(id);
                            }}
                          >
                            v{t().planVersion ?? 1} · {t().planStatus} ↗
                          </button>
                        </div>
                      </Show>

                      <div class="prop">
                        <span>Labels</span>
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
                              <option value="">+ label</option>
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
                  <span>Updated {new Date(t().updated).toLocaleString()}</span>
                  <button type="button" class="icon-btn danger" onClick={() => void removeTask()}>
                    Delete task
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
