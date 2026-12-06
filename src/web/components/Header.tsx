import { For, Show, createSignal } from "solid-js";
import { DATABASE_FILE, PRODUCT_NAME } from "../../shared/brand";
import { openPrompt } from "./DialogModal";
import {
  boardState,
  filterText,
  filterWho,
  online,
  openPlan,
  openTask,
  projId,
  renameProject,
  saveAndReload,
  savedLabel,
  setFilterText,
  setFilterWho,
  setSortMode,
  showBoard,
  showProjectChat,
  sortMode,
  viewMode,
} from "../state/board";
import { openPalette } from "./Palette";
import { openSettings } from "./SettingsDrawer";
import { SyncBaseButton } from "./SyncBaseButton";
import { captureFilterFlip, getBoardElement, playFilterFlip } from "../state/motion";

function withFilterFlip(apply: () => void) {
  const el = getBoardElement();
  const state = captureFilterFlip(el);
  apply();
  if (state) {
    queueMicrotask(() => playFilterFlip(el, state));
  }
}

export function Header() {
  const [renaming, setRenaming] = createSignal(false);
  const [draftName, setDraftName] = createSignal("");

  let inputRef: HTMLInputElement | undefined;

  function startRename() {
    setDraftName(boardState.settings.board || boardState.project.name || projId());
    setRenaming(true);
    queueMicrotask(() => inputRef?.focus());
  }

  function commitRename() {
    if (!renaming()) return;
    setRenaming(false);
    const val = draftName().trim();
    if (val && projId()) {
      void renameProject(projId(), val);
    }
  }

  async function addNewTask() {
    const title = await openPrompt({
      title: "Thêm công việc mới",
      placeholder: "Nhập tiêu đề công việc...",
      confirmText: "Tạo công việc",
    });
    if (!title?.trim()) return;
    await saveAndReload("create_task", { title: title.trim() });
    const latest = [...boardState.tasks].sort((a, b) => b.created - a.created)[0];
    if (latest) openTask(latest.id);
  }

  return (
    <header>
      <div class="brand" onClick={() => !renaming() && startRename()}>
        <img class="logo" src="/logo.svg" alt={PRODUCT_NAME} />
        <Show
          when={renaming()}
          fallback={<span id="boardName">{boardState.settings.board || PRODUCT_NAME}</span>}
        >
          <input
            ref={inputRef}
            value={draftName()}
            onInput={(e) => setDraftName(e.currentTarget.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        </Show>
      </div>

      <span class="sync" title={boardState.db || DATABASE_FILE}>
        <span class={`dot ${online() === false ? "off" : ""}`} />
        <span id="dbName">{online() === false ? "Ngoại tuyến" : "SQLite"}</span>
      </span>

      <span style={{ color: "var(--muted)", "font-size": "12px" }}>{savedLabel()}</span>

      <div class="seg" style={{ "margin-left": "6px" }}>
        <button
          type="button"
          class={viewMode() === "board" ? "on" : ""}
          onClick={() => showBoard()}
        >
          Bảng
        </button>
        <button
          type="button"
          class={viewMode() === "plans" ? "on" : ""}
          onClick={() => openPlan(null)}
        >
          Kế hoạch
        </button>
        <button
          type="button"
          class={viewMode() === "chat" ? "on" : ""}
          aria-pressed={viewMode() === "chat"}
          disabled={!projId()}
          onClick={showProjectChat}
        >
          Chat AI
        </button>
      </div>

      <div class="spacer" />

      <Show when={viewMode() !== "chat"}>
        <input
          class="search"
          placeholder="Lọc trên bảng..."
          value={filterText()}
          onInput={(e) => withFilterFlip(() => setFilterText(e.currentTarget.value))}
        />

        <select
          class="ctl"
          aria-label="Lọc theo người phụ trách"
          value={filterWho()}
          onChange={(e) => withFilterFlip(() => setFilterWho(e.currentTarget.value))}
        >
          <option value="">Tất cả phụ trách</option>
          <option value="__none">Chưa giao</option>
          <For each={boardState.members}>
            {(m) => <option value={m.name}>{m.name}</option>}
          </For>
        </select>

        <select
          class="ctl"
          aria-label="Thứ tự sắp xếp"
          value={sortMode()}
          onChange={(e) => withFilterFlip(() => setSortMode(e.currentTarget.value))}
        >
          <option value="updated">Sắp xếp: Cập nhật</option>
          <option value="manual">Sắp xếp: Thủ công</option>
          <option value="priority">Sắp xếp: Ưu tiên</option>
          <option value="created">Sắp xếp: Mới tạo</option>
        </select>
      </Show>

      <button class="ctl" type="button" onClick={() => openPalette()} title="Tìm kiếm toàn cục (/)">
        🔎 <span class="kbd">/</span>
      </button>

      <button class="ctl" type="button" onClick={() => openSettings()} title="Cài đặt">
        ⚙ Cài đặt
      </button>

      <Show when={viewMode() !== "chat"}>
        <SyncBaseButton />

        <button class="btn" type="button" onClick={() => void addNewTask()}>
          + Thêm việc
        </button>
      </Show>
    </header>
  );
}
