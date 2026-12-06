import { For, Show, createEffect, createSignal } from "solid-js";
import { ACCENTS, PERM_NAMES } from "../../shared/constants";
import type { Board, Column, Label, Member, Settings } from "../../shared/types";
import { openConfirm } from "./DialogModal";
import { boardState, loadBoard, loadProjects, openTask, projId, saveAndReload, showToast } from "../state/board";
import { animatePanelIn, motionEnabled, setMotionEnabled } from "../state/motion";
import { accentColor, setAccent, setTheme, themeMode } from "../state/theme";
import { accentLabel, permLabel, roleLabel, themeLabel } from "../lib/vi";
import { WorktreeDashboard } from "./WorktreeDashboard";
import { McpDiagnostics } from "./McpDiagnostics";
import { CodeModeSettings } from "./CodeModeSettings";

const [settingsOpen, setSettingsOpen] = createSignal(false);

export function openSettings() {
  setSettingsOpen(true);
}

export function closeSettings() {
  setSettingsOpen(false);
}

export { settingsOpen };

type SectionId = "general" | "columns" | "labels" | "members" | "appearance" | "data" | "worktrees" | "mcp" | "code-mode";

const SECTIONS: ReadonlyArray<{ id: SectionId; label: string }> = [
  { id: "general", label: "Chung" },
  { id: "columns", label: "Cột" },
  { id: "labels", label: "Nhãn" },
  { id: "members", label: "Thành viên & Agent" },
  { id: "worktrees", label: "Worktree" },
  { id: "mcp", label: "Kết nối MCP" },
  { id: "code-mode", label: "Code Mode" },
  { id: "appearance", label: "Giao diện" },
  { id: "data", label: "Dữ liệu" },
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
  let drawerRef: HTMLElement | undefined;

  createEffect(() => {
    if (settingsOpen()) {
      setStDraft({
        ...boardState.settings,
        perms: { ...boardState.settings.perms },
      });
      setColsDraft(boardState.columns.map((c) => ({ ...c })));
      setLabelsDraft(boardState.labels.map((l) => ({ ...l })));
      setMembersDraft(boardState.members.map((m) => ({ ...m })));
      queueMicrotask(() => animatePanelIn(drawerRef, "drawer"));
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
      showToast((err as Error).message || "Tệp JSON nhập vào không hợp lệ");
    } finally {
      input.value = "";
    }
  }

  async function clearAllTasks() {
    const ok = await openConfirm({
      title: "Xóa toàn bộ công việc?",
      message: `Xóa TOÀN BỘ công việc trong "${boardState.settings.board}"? Thao tác này không thể hoàn tác.`,
      confirmText: "Xóa toàn bộ",
      danger: true,
    });
    if (!ok) return;
    await saveAndReload("delete_all_tasks", {});
  }

  return (
    <>
      <div class={`scrim ${settingsOpen() ? "show" : ""}`} onClick={() => closeSettings()} />
      <aside ref={drawerRef} class={`drawer ${settingsOpen() ? "open" : ""}`} aria-label="Cài đặt">
        <div class="d-top">
          <span>Cài đặt · {boardState.settings.board || projId()}</span>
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
                <h3>Cài đặt chung</h3>
                <p>Tên bảng, tiền tố mã công việc, chế độ lưu tệp và quy tắc tự lưu trữ.</p>

                <div class="field">
                  <span>Tên bảng</span>
                  <input
                    class="inp"
                    value={stDraft().board}
                    onInput={(e) => setStDraft({ ...stDraft(), board: e.currentTarget.value })}
                  />
                </div>

                <div class="field">
                  <span>
                    Tiền tố mã <small>Dùng khi tạo mã công việc mới (vd: KB-12)</small>
                  </span>
                  <input
                    class="inp"
                    value={stDraft().prefix}
                    onInput={(e) => setStDraft({ ...stDraft(), prefix: e.currentTarget.value })}
                  />
                </div>

                <div class="field">
                  <span>
                    Nhánh gốc (Git) <small>Nhánh mẹ mặc định để tách nhánh mới (vd: main)</small>
                  </span>
                  <input
                    class="inp"
                    placeholder="main"
                    value={stDraft().baseBranch ?? "main"}
                    onInput={(e) => setStDraft({ ...stDraft(), baseBranch: e.currentTarget.value })}
                  />
                </div>

                <div class="field">
                  <span>
                    Được merge vào nhánh gốc{" "}
                    <small>Chuyển task đã duyệt và còn nhánh cần merge sang cột Chờ merge</small>
                  </span>
                  <input
                    type="checkbox"
                    class="toggle"
                    checked={Boolean(stDraft().allowMergeToBase)}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), allowMergeToBase: e.currentTarget.checked })
                    }
                  />
                </div>

                <div class="field">
                  <span>
                    Dùng Git Worktree riêng cho mỗi task{" "}
                    <small>Tạo thư mục worktree tách biệt khi agent bắt đầu task để làm song song không xung đột</small>
                  </span>
                  <input
                    type="checkbox"
                    class="toggle"
                    checked={Boolean(stDraft().useWorktrees)}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), useWorktrees: e.currentTarget.checked })
                    }
                  />
                </div>

                <div class="field">
                  <span>Cột mặc định</span>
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
                  <span>Phụ trách mặc định</span>
                  <select
                    class="inp"
                    value={stDraft().defaultAssignee}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), defaultAssignee: e.currentTarget.value })
                    }
                  >
                    <option value="">Chưa giao</option>
                    <For each={boardState.members}>
                      {(m) => <option value={m.name}>{m.name}</option>}
                    </For>
                  </select>
                </div>

                <div class="field">
                  <span>
                    Tự lưu trữ sau (ngày) <small>0 = không bao giờ ẩn thẻ đã xong</small>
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
                  <span>Lưu kế hoạch</span>
                  <select
                    class="inp"
                    value={stDraft().planStorage ?? ""}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), planStorage: e.currentTarget.value })
                    }
                  >
                    <option value="">Chỉ lưu trong cơ sở dữ liệu</option>
                    <option value="files">Đồng bộ 2 chiều (.duxtea-agent-task-manager/plans/)</option>
                  </select>
                </div>

                <div class="field">
                  <span>Xuất ticket YAML</span>
                  <select
                    class="inp"
                    value={stDraft().ticketStorage ?? ""}
                    onChange={(e) =>
                      setStDraft({ ...stDraft(), ticketStorage: e.currentTarget.value })
                    }
                  >
                    <option value="">Chỉ lưu trong cơ sở dữ liệu</option>
                    <option value="files">Xuất tệp YAML (.duxtea-agent-task-manager/tasks/)</option>
                  </select>
                </div>

                <div style={{ "margin-top": "16px" }}>
                  <button type="button" class="btn" onClick={() => void saveGeneral()}>
                    Lưu cài đặt
                  </button>
                </div>
              </div>
            </Show>

            <Show when={settingsOpen() && section() === "worktrees"}>
              <WorktreeDashboard openTask={(id) => {
                closeSettings();
                openTask(id);
              }} />
            </Show>

            <Show when={settingsOpen() && section() === "mcp"}>
              <McpDiagnostics />
            </Show>
            <Show when={settingsOpen() && section() === "code-mode"}>
              <CodeModeSettings />
            </Show>

            <Show when={section() === "columns"}>
              <div class="s-sec">
                <h3>Quản lý cột</h3>
                <p>Cấu hình thứ tự, màu sắc, giới hạn WIP và vai trò cột (hoàn thành / đóng).</p>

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
                          title="Giới hạn WIP (0 = không giới hạn)"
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
                          <option value="">{roleLabel("")}</option>
                          <option value="pending_merge">{roleLabel("pending_merge")}</option>
                          <option value="done">{roleLabel("done")}</option>
                          <option value="closed">{roleLabel("closed")}</option>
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
                    placeholder="Tên cột mới"
                    value={newColName()}
                    onInput={(e) => setNewColName(e.currentTarget.value)}
                  />
                  <button type="button" class="ctl" onClick={addColumn}>
                    + Thêm
                  </button>
                  <button type="button" class="btn" onClick={() => void saveCols()}>
                    Lưu cột
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "labels"}>
              <div class="s-sec">
                <h3>Nhãn phân loại</h3>
                <p>Quản lý nhãn và màu sắc trong dự án.</p>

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
                        <small style={{ color: "var(--muted)" }}>{lbl.tasks} thẻ</small>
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
                    placeholder="Tên nhãn mới"
                    value={newLabelName()}
                    onInput={(e) => setNewLabelName(e.currentTarget.value)}
                  />
                  <button type="button" class="ctl" onClick={addLabelRow}>
                    + Thêm
                  </button>
                  <button type="button" class="btn" onClick={() => void saveLabelsList()}>
                    Lưu nhãn
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "members"}>
              <div class="s-sec">
                <h3>Thành viên & Quyền của Agent</h3>
                <p>Quản lý thành viên con người/agent và quyền hạn của AI agent qua MCP trong dự án.</p>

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
                          <option value="">biểu tượng tự động</option>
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
                    placeholder="Tên thành viên (chữ thường)"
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
                    + Thêm
                  </button>
                  <button type="button" class="btn" onClick={() => void saveMembersList()}>
                    Lưu thành viên
                  </button>
                </div>

                <h4>Quyền của Agent</h4>
                <For each={Object.entries(PERM_NAMES)}>
                  {([key, label]) => (
                    <div class="field">
                      <span>{permLabel(key, label)}</span>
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
                    Lưu phân quyền
                  </button>
                </div>
              </div>
            </Show>

            <Show when={section() === "appearance"}>
              <div class="s-sec">
                <h3>Giao diện</h3>
                <p>Tùy chọn được lưu trên trình duyệt của bạn (localStorage).</p>

                <div class="field">
                  <span>Chủ đề</span>
                  <div class="seg">
                    <For each={["system", "light", "dark"] as const}>
                      {(mode) => (
                        <button
                          type="button"
                          class={themeMode() === mode ? "on" : ""}
                          onClick={() => setTheme(mode)}
                        >
                          {themeLabel(mode)}
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="field">
                  <span>Màu nhấn</span>
                  <div class="swatches">
                    <For each={ACCENTS}>
                      {([name, hex]) => (
                        <button
                          type="button"
                          class={`sw ${accentColor() === hex ? "on" : ""}`}
                          title={accentLabel(name)}
                          style={{ background: hex }}
                          onClick={() => setAccent(hex)}
                        />
                      )}
                    </For>
                  </div>
                </div>

                <div class="field">
                  <span>Hiệu ứng chuyển động</span>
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
                <h3>Dữ liệu</h3>
                <p>Xuất, nhập hoặc đặt lại toàn bộ công việc cho dự án này.</p>

                <div class="field">
                  <span>Xuất JSON</span>
                  <a
                    class="ctl"
                    style={{ "text-decoration": "none", display: "inline-block" }}
                    href={`/api/p/${encodeURIComponent(projId())}/export`}
                  >
                    Tải xuống JSON bảng
                  </a>
                </div>

                <div class="field">
                  <span>Nhập JSON</span>
                  <input type="file" accept=".json,application/json" onChange={(e) => void handleImportFile(e)} />
                </div>

                <div class="field">
                  <span class="danger">Xóa toàn bộ công việc</span>
                  <button type="button" class="ctl danger" onClick={() => void clearAllTasks()}>
                    Xóa toàn bộ công việc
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
