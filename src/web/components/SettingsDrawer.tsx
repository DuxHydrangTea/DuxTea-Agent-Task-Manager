import { For, Show, createEffect, createSignal } from "solid-js";
import { ACCENTS, PERM_NAMES } from "../../shared/constants";
import type { Board, Column, Label, Member, Settings } from "../../shared/types";
import { boardState, loadBoard, loadProjects, projId, saveAndReload, showToast } from "../state/board";
import { motionEnabled, setMotionEnabled } from "../state/motion";
import { accentColor, setAccent, setTheme, themeMode } from "../state/theme";

const [settingsOpen, setSettingsOpen] = createSignal(false);

export function openSettings() {
  setSettingsOpen(true);
}

export function closeSettings() {
  setSettingsOpen(false);
}

export { settingsOpen };

type SectionId = "general" | "columns" | "labels" | "members" | "appearance" | "data";

const SECTIONS: ReadonlyArray<{ id: SectionId; label: string }> = [
  { id: "general", label: "General" },
  { id: "columns", label: "Columns" },
  { id: "labels", label: "Labels" },
  { id: "members", label: "Members & Agents" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Data" },
];

const GLYPH_KEYS = ["user", "bot", "claude", "codex", "pi", "opencode", "gemini", "cursor", "copilot"];

export function SettingsDrawer() {
  const [section, setSection] = createSignal<SectionId>("general");
  const [stDraft, setStDraft] = createSignal<Settings>({
    board: "",
    prefix: "KB",
    defaultCol: "todo",
    defaultAssignee: "",
    archiveDays: 0,
    planStorage: "",
    ticketStorage: "",
    me: "",
    perms: {},
  });
  const [colsDraft, setColsDraft] = createSignal<Column[]>([]);
  const [labelsDraft, setLabelsDraft] = createSignal<Label[]>([]);
  const [membersDraft, setMembersDraft] = createSignal<Member[]>([]);
  const [newColName, setNewColName] = createSignal("");
  const [newLabelName, setNewLabelName] = createSignal("");
  const [newMemberName, setNewMemberName] = createSignal("");
  const [newMemberAgent, setNewMemberAgent] = createSignal(false);

  createEffect(() => {
    if (settingsOpen()) {
      setStDraft({
        ...boardState.settings,
        perms: { ...boardState.settings.perms },
      });
      setColsDraft(boardState.columns.map((c) => ({ ...c })));
      setLabelsDraft(boardState.labels.map((l) => ({ ...l })));
      setMembersDraft(boardState.members.map((m) => ({ ...m })));
    }
  });

  async function saveGeneral() {
    await saveAndReload("save_settings", stDraft());
    await loadProjects();
  }

  async function saveCols() {
    await saveAndReload("save_columns", colsDraft());
  }

  function addColumn() {
    const name = newColName().trim();
    if (!name) return;
    const id = name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    if (!id) return;
    setNewColName("");
    setColsDraft((prev) => [...prev, { id, name, color: "#61afef", wip: 0, role: "" }]);
  }

  async function saveLabelsList() {
    await saveAndReload("save_labels", labelsDraft());
  }

  function addLabelRow() {
    const name = newLabelName().trim();
    if (!name) return;
    setNewLabelName("");
    setLabelsDraft((prev) => [...prev, { name, color: "#61afef", tasks: 0 }]);
  }

  async function saveMembersList() {
    await saveAndReload("save_members", membersDraft());
  }

  function addMemberRow() {
    const name = newMemberName().trim().toLowerCase();
    if (!name) return;
    setNewMemberName("");
    setMembersDraft((prev) => [
      ...prev,
      { name, color: newMemberAgent() ? "#56b6c2" : "#c678dd", agent: newMemberAgent() },
    ]);
  }

  async function handleImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Board;
      await saveAndReload("import", parsed);
      await loadBoard();
    } catch (err) {
      showToast((err as Error).message || "Invalid JSON import");
    } finally {
      input.value = "";
    }
  }

  async function clearAllTasks() {
    if (!confirm(`Delete ALL tasks in "${boardState.settings.board}"? This cannot be undone.`)) {
      return;
    }
    await saveAndReload("delete_all_tasks", {});
  }

  return (
    <>
      <div class={`scrim ${settingsOpen() ? "show" : ""}`} onClick={() => closeSettings()} />
      <aside class={`drawer ${settingsOpen() ? "open" : ""}`} aria-label="Settings">
        <div class="d-top">
          <span>Settings · {boardState.settings.board || projId()}</span>
          <div class="spacer" />
          <button class="icon-btn" type="button" onClick={() => closeSettings()}>
            ✕
          </button>
        </div>

        <div class="s-body">
          <nav class="s-nav">
            <For each={SECTIONS}>
              {(sec) => (
                <button
                  type="button"
                  class={section() === sec.id ? "on" : ""}
                  onClick={() => setSection(sec.id)}
                >
                  {sec.label}
                </button>
              )}
            </For>
          </nav>

          <div class="s-main">
            <Show when={section() === "general"}>
              <div class="s-sec">
                <h3>General</h3>
                <p>Board name, task ID prefix, storage modes, and archive policy.</p>

                <div class="field">
                  <span>Board name</span>
                  <input
                    class="inp"
                    value={stDraft().board}
                    onInput={(e) => setStDraft({ ...stDraft(), board: e.currentTarget.value })}
                  />
                </div>

                <div class="field">
                  <span>
                    Task prefix <small>Used for new IDs (e.g. KB-12)</small>
                  </span>
                  <input
                    class="inp"
                    value={stDraft().prefix}
                    onInput={(e) => setStDraft({ ...stDraft(), prefix: e.currentTarget.value })}
                  />
                </div>

                <div class="field">
                  <span>Default column</span>
                  <select
                    class="inp"
                    value={stDraft().defaultCol}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), defaultCol: e.currentTarget.value })
                    }
                  >
                    <For each={boardState.columns}>
                      {(c) => <option value={c.id}>{c.name}</option>}
                    </For>
                  </select>
                </div>

                <div class="field">
                  <span>Default assignee</span>
                  <select
                    class="inp"
                    value={stDraft().defaultAssignee}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), defaultAssignee: e.currentTarget.value })
                    }
                  >
                    <option value="">Unassigned</option>
                    <For each={boardState.members}>
                      {(m) => <option value={m.name}>{m.name}</option>}
                    </For>
                  </select>
                </div>

                <div class="field">
                  <span>
                    Auto-archive days <small>0 = never hide finished tasks</small>
                  </span>
                  <input
                    class="inp"
                    type="number"
                    min="0"
                    value={stDraft().archiveDays}
                    onInput={(e) =>
                      setStDraft({
                        ...stDraft(),
                        archiveDays: Number(e.currentTarget.value) || 0,
                      })
                    }
                  />
                </div>

                <div class="field">
                  <span>Plan storage</span>
                  <select
                    class="inp"
                    value={stDraft().planStorage ?? ""}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), planStorage: e.currentTarget.value })
                    }
                  >
                    <option value="">Database only</option>
                    <option value="files">Two-way files (.agent-kanban/plans/)</option>
                  </select>
                </div>

                <div class="field">
                  <span>Ticket export</span>
                  <select
                    class="inp"
                    value={stDraft().ticketStorage ?? ""}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), ticketStorage: e.currentTarget.value })
                    }
                  >
                    <option value="">Database only</option>
                    <option value="files">YAML export (.agent-kanban/tasks/)</option>
                  </select>
                </div>

                <div style={{ "margin-top": "16px" }}>
                  <button type="button" class="btn" onClick={() => void saveGeneral()}>
                    Save settings
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "columns"}>
              <div class="s-sec">
                <h3>Columns</h3>
                <p>Configure column order, colors, WIP limits, and roles (done / closed).</p>

                <div class="list">
                  <For each={colsDraft()}>
                    {(col, idx) => (
                      <div class="row-i">
                        <input
                          type="color"
                          value={col.color}
                          onInput={(e) => {
                            const next = [...colsDraft()];
                            next[idx()] = { ...col, color: e.currentTarget.value };
                            setColsDraft(next);
                          }}
                        />
                        <input
                          class="inp grow"
                          value={col.name}
                          onInput={(e) => {
                            const next = [...colsDraft()];
                            next[idx()] = { ...col, name: e.currentTarget.value };
                            setColsDraft(next);
                          }}
                        />
                        <input
                          class="inp num"
                          type="number"
                          min="0"
                          title="WIP limit (0 = unlimited)"
                          value={col.wip ?? 0}
                          onInput={(e) => {
                            const next = [...colsDraft()];
                            next[idx()] = { ...col, wip: Number(e.currentTarget.value) || 0 };
                            setColsDraft(next);
                          }}
                        />
                        <select
                          class="inp role"
                          value={col.role}
                          onChange={(e) => {
                            const next = [...colsDraft()];
                            next[idx()] = { ...col, role: e.currentTarget.value };
                            setColsDraft(next);
                          }}
                        >
                          <option value="">normal</option>
                          <option value="done">done</option>
                          <option value="closed">closed</option>
                        </select>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={() => {
                            if (idx() === 0) return;
                            const next = [...colsDraft()];
                            [next[idx() - 1], next[idx()]] = [next[idx()], next[idx() - 1]];
                            setColsDraft(next);
                          }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          onClick={() => {
                            if (idx() >= colsDraft().length - 1) return;
                            const next = [...colsDraft()];
                            [next[idx()], next[idx() + 1]] = [next[idx() + 1], next[idx()]];
                            setColsDraft(next);
                          }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          class="icon-btn danger"
                          onClick={() => setColsDraft(colsDraft().filter((_, i) => i !== idx()))}
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </For>
                </div>

                <div style={{ display: "flex", gap: "8px", "margin-top": "12px" }}>
                  <input
                    class="inp"
                    placeholder="New column name"
                    value={newColName()}
                    onInput={(e) => setNewColName(e.currentTarget.value)}
                  />
                  <button type="button" class="ctl" onClick={addColumn}>
                    + Add
                  </button>
                  <button type="button" class="btn" onClick={() => void saveCols()}>
                    Save columns
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "labels"}>
              <div class="s-sec">
                <h3>Labels</h3>
                <p>Manage project labels and colors.</p>

                <div class="list">
                  <For each={labelsDraft()}>
                    {(lbl, idx) => (
                      <div class="row-i">
                        <input
                          type="color"
                          value={lbl.color}
                          onInput={(e) => {
                            const next = [...labelsDraft()];
                            next[idx()] = { ...lbl, color: e.currentTarget.value };
                            setLabelsDraft(next);
                          }}
                        />
                        <input
                          class="inp grow"
                          value={lbl.name}
                          onInput={(e) => {
                            const next = [...labelsDraft()];
                            next[idx()] = { ...lbl, name: e.currentTarget.value };
                            setLabelsDraft(next);
                          }}
                        />
                        <small style={{ color: "var(--muted)" }}>{lbl.tasks} tasks</small>
                        <button
                          type="button"
                          class="icon-btn danger"
                          onClick={() =>
                            setLabelsDraft(labelsDraft().filter((_, i) => i !== idx()))
                          }
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </For>
                </div>

                <div style={{ display: "flex", gap: "8px", "margin-top": "12px" }}>
                  <input
                    class="inp"
                    placeholder="New label name"
                    value={newLabelName()}
                    onInput={(e) => setNewLabelName(e.currentTarget.value)}
                  />
                  <button type="button" class="ctl" onClick={addLabelRow}>
                    + Add
                  </button>
                  <button type="button" class="btn" onClick={() => void saveLabelsList()}>
                    Save labels
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "members"}>
              <div class="s-sec">
                <h3>Members & Agent Permissions</h3>
                <p>Control human/agent members and what MCP agents can do in this project.</p>

                <div class="list" style={{ "margin-bottom": "14px" }}>
                  <For each={membersDraft()}>
                    {(m, idx) => (
                      <div class="row-i">
                        <input
                          type="color"
                          value={m.color}
                          onInput={(e) => {
                            const next = [...membersDraft()];
                            next[idx()] = { ...m, color: e.currentTarget.value };
                            setMembersDraft(next);
                          }}
                        />
                        <input
                          class="inp grow"
                          value={m.name}
                          onInput={(e) => {
                            const next = [...membersDraft()];
                            next[idx()] = { ...m, name: e.currentTarget.value };
                            setMembersDraft(next);
                          }}
                        />
                        <select
                          class="inp role"
                          value={m.icon ?? ""}
                          onChange={(e) => {
                            const next = [...membersDraft()];
                            next[idx()] = { ...m, icon: e.currentTarget.value };
                            setMembersDraft(next);
                          }}
                        >
                          <option value="">auto icon</option>
                          <For each={GLYPH_KEYS}>{(g) => <option value={g}>{g}</option>}</For>
                        </select>
                        <label style={{ display: "flex", gap: "4px", "align-items": "center" }}>
                          <input
                            type="checkbox"
                            checked={Boolean(m.agent)}
                            onChange={(e) => {
                              const next = [...membersDraft()];
                              next[idx()] = { ...m, agent: e.currentTarget.checked };
                              setMembersDraft(next);
                            }}
                          />
                          <span>Agent</span>
                        </label>
                        <button
                          type="button"
                          class="icon-btn danger"
                          onClick={() =>
                            setMembersDraft(membersDraft().filter((_, i) => i !== idx()))
                          }
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </For>
                </div>

                <div style={{ display: "flex", gap: "8px", "margin-bottom": "24px", "align-items": "center" }}>
                  <input
                    class="inp"
                    placeholder="Member name (lowercase)"
                    value={newMemberName()}
                    onInput={(e) => setNewMemberName(e.currentTarget.value)}
                  />
                  <label style={{ display: "flex", gap: "4px", "align-items": "center" }}>
                    <input
                      type="checkbox"
                      checked={newMemberAgent()}
                      onChange={(e) => setNewMemberAgent(e.currentTarget.checked)}
                    />
                    <span>Agent</span>
                  </label>
                  <button type="button" class="ctl" onClick={addMemberRow}>
                    + Add
                  </button>
                  <button type="button" class="btn" onClick={() => void saveMembersList()}>
                    Save members
                  </button>
                </div>

                <h4>Agent Permissions</h4>
                <For each={Object.entries(PERM_NAMES)}>
                  {([key, label]) => (
                    <div class="field">
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        class="toggle"
                        checked={Boolean(stDraft().perms[key])}
                        onChange={(e) => {
                          setStDraft({
                            ...stDraft(),
                            perms: { ...stDraft().perms, [key]: e.currentTarget.checked },
                          });
                        }}
                      />
                    </div>
                  )}
                </For>

                <div style={{ "margin-top": "14px" }}>
                  <button type="button" class="btn" onClick={() => void saveGeneral()}>
                    Save permissions
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "appearance"}>
              <div class="s-sec">
                <h3>Appearance</h3>
                <p>Saved in your browser (localStorage).</p>

                <div class="field">
                  <span>Theme</span>
                  <div class="seg">
                    <For each={["system", "light", "dark"] as const}>
                      {(mode) => (
                        <button
                          type="button"
                          class={themeMode() === mode ? "on" : ""}
                          onClick={() => setTheme(mode)}
                        >
                          {mode}
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="field">
                  <span>Accent color</span>
                  <div class="swatches">
                    <For each={ACCENTS}>
                      {([name, hex]) => (
                        <button
                          type="button"
                          class={`sw ${accentColor() === hex ? "on" : ""}`}
                          title={name}
                          style={{ background: hex }}
                          onClick={() => setAccent(hex)}
                        />
                      )}
                    </For>
                  </div>
                </div>

                <div class="field">
                  <span>Live animations</span>
                  <input
                    type="checkbox"
                    class="toggle"
                    checked={motionEnabled()}
                    onChange={(e) => setMotionEnabled(e.currentTarget.checked)}
                  />
                </div>
              </div>
            </Show>

            <Show when={section() === "data"}>
              <div class="s-sec">
                <h3>Data</h3>
                <p>Export, import, or reset tasks for this project.</p>

                <div class="field">
                  <span>Export JSON</span>
                  <a
                    class="ctl"
                    style={{ "text-decoration": "none", display: "inline-block" }}
                    href={`/api/p/${encodeURIComponent(projId())}/export`}
                  >
                    Download board JSON
                  </a>
                </div>

                <div class="field">
                  <span>Import JSON</span>
                  <input type="file" accept=".json,application/json" onChange={(e) => void handleImportFile(e)} />
                </div>

                <div class="field">
                  <span class="danger">Delete all tasks</span>
                  <button type="button" class="ctl danger" onClick={() => void clearAllTasks()}>
                    Delete all tasks
                  </button>
                </div>
              </div>
            </Show>
          </div>
        </div>
      </aside>
    </>
  );
}
