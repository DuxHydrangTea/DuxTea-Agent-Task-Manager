import { For, Show, createSignal } from "solid-js";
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
  sortMode,
  viewMode,
} from "../state/board";
import { openPalette } from "./Palette";
import { openSettings } from "./SettingsDrawer";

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
    const title = prompt("Task title:");
    if (!title?.trim()) return;
    await saveAndReload("create_task", { title: title.trim() });
    const latest = [...boardState.tasks].sort((a, b) => b.created - a.created)[0];
    if (latest) openTask(latest.id);
  }

  return (
    <header>
      <div class="brand" onClick={() => !renaming() && startRename()}>
        <img class="logo" src="/logo.svg" alt="agent-kanban" />
        <Show
          when={renaming()}
          fallback={<span id="boardName">{boardState.settings.board || "agent-kanban"}</span>}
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

      <span class="sync" title={boardState.db || "kanban.db"}>
        <span class={`dot ${online() === false ? "off" : ""}`} />
        <span id="dbName">{online() === false ? "Offline" : "SQLite"}</span>
      </span>

      <span style={{ color: "var(--muted)", "font-size": "12px" }}>{savedLabel()}</span>

      <div class="seg" style={{ "margin-left": "6px" }}>
        <button
          type="button"
          class={viewMode() === "board" ? "on" : ""}
          onClick={() => showBoard()}
        >
          Board
        </button>
        <button
          type="button"
          class={viewMode() === "plans" ? "on" : ""}
          onClick={() => openPlan(null)}
        >
          Plans
        </button>
      </div>

      <div class="spacer" />

      <input
        class="search"
        placeholder="Filter board..."
        value={filterText()}
        onInput={(e) => setFilterText(e.currentTarget.value)}
      />

      <select
        class="ctl"
        aria-label="Filter by assignee"
        value={filterWho()}
        onChange={(e) => setFilterWho(e.currentTarget.value)}
      >
        <option value="">All assignees</option>
        <option value="__none">Unassigned</option>
        <For each={boardState.members}>
          {(m) => <option value={m.name}>{m.name}</option>}
        </For>
      </select>

      <select
        class="ctl"
        aria-label="Sort order"
        value={sortMode()}
        onChange={(e) => setSortMode(e.currentTarget.value)}
      >
        <option value="updated">Sort: Updated</option>
        <option value="manual">Sort: Manual</option>
        <option value="priority">Sort: Priority</option>
        <option value="created">Sort: Created</option>
      </select>

      <button class="ctl" type="button" onClick={() => openPalette()} title="Global search (/)">
        🔎 <span class="kbd">/</span>
      </button>

      <button class="ctl" type="button" onClick={() => openSettings()} title="Settings">
        ⚙ Settings
      </button>

      <button class="btn" type="button" onClick={() => void addNewTask()}>
        + New task
      </button>
    </header>
  );
}
