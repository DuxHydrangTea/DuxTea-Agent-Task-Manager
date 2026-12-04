import { For, Show, createSignal } from "solid-js";
import {
  addProject,
  deleteProject,
  projColor,
  projId,
  projOpen,
  projects,
  renameProject,
  switchProject,
} from "../state/board";

export function ProjectsSidebar() {
  const [addingName, setAddingName] = createSignal("");
  const [addingDir, setAddingDir] = createSignal("");
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameVal, setRenameVal] = createSignal("");

  async function handleAdd(e: Event) {
    e.preventDefault();
    const name = addingName().trim();
    if (!name) return;
    await addProject(name, addingDir().trim());
    setAddingName("");
    setAddingDir("");
  }

  function startRename(pid: string, name: string, e: Event) {
    e.stopPropagation();
    setRenamingId(pid);
    setRenameVal(name);
  }

  function commitRename(pid: string) {
    if (renamingId() !== pid) return;
    setRenamingId(null);
    const val = renameVal().trim();
    if (val) void renameProject(pid, val);
  }

  return (
    <aside class={`projects ${projOpen() ? "open" : ""}`} aria-label="Projects">
      <h3>
        <span>Projects</span>
      </h3>

      <div class="plist">
        <For each={projects()}>
          {(p) => (
            <div
              class={`pitem ${p.id === projId() ? "on" : ""}`}
              onClick={() => void switchProject(p.id)}
            >
              <span class="pi" style={{ background: projColor(p.id) }}>
                {p.name.slice(0, 1).toUpperCase()}
              </span>
              <div class="pn">
                <Show
                  when={renamingId() === p.id}
                  fallback={
                    <>
                      <b>{p.name}</b>
                      <small>{p.dir || p.id}</small>
                    </>
                  }
                >
                  <input
                    value={renameVal()}
                    autofocus
                    onClick={(e) => e.stopPropagation()}
                    onInput={(e) => setRenameVal(e.currentTarget.value)}
                    onBlur={() => commitRename(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setRenamingId(null);
                    }}
                  />
                </Show>
              </div>
              <span class="count">
                {p.open}/{p.total}
              </span>
              <button
                class="pact"
                type="button"
                title="Rename"
                onClick={(e) => startRename(p.id, p.name, e)}
              >
                ✎
              </button>
              <button
                class="pact del"
                type="button"
                title="Delete project"
                onClick={(e) => {
                  e.stopPropagation();
                  void deleteProject(p.id);
                }}
              >
                ✕
              </button>
            </div>
          )}
        </For>
      </div>

      <form class="padd" onSubmit={(e) => void handleAdd(e)}>
        <input
          class="inp"
          placeholder="New project name"
          value={addingName()}
          onInput={(e) => setAddingName(e.currentTarget.value)}
        />
        <input
          class="inp"
          placeholder="Folder path (optional)"
          value={addingDir()}
          onInput={(e) => setAddingDir(e.currentTarget.value)}
        />
        <button class="btn" type="submit">
          Add project
        </button>
      </form>
    </aside>
  );
}
