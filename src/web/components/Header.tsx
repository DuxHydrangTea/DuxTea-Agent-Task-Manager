import { Show, createSignal } from "solid-js";
import {
  boardState,
  online,
  projId,
  renameProject,
  savedLabel,
  saveAndReload,
  openTask,
} from "../state/board";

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

      <div class="spacer" />

      <button class="btn" type="button" onClick={() => void addNewTask()}>
        + New task
      </button>
    </header>
  );
}
