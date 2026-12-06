import { Match, Show, Switch, createSignal, onCleanup, onMount } from "solid-js";
import { ActivityBubble } from "./components/ActivityBubble";
import { Board } from "./components/Board";
import { DiagramModal } from "./components/DiagramModal";
import { DialogModal, closeDialog, dialogOpen } from "./components/DialogModal";
import { Header } from "./components/Header";
import { Palette, closePalette, openPalette, palOpen } from "./components/Palette";
import { PlansViewer } from "./components/PlansViewer";
import { Presentation } from "./components/Presentation";
import { ProjectsSidebar } from "./components/ProjectsSidebar";
import { ProjectChat } from "./components/ProjectChat";
import { SettingsDrawer, closeSettings } from "./components/SettingsDrawer";
import { TaskDrawer } from "./components/TaskDrawer";
import {
  bootApp,
  closeTask,
  projId,
  projOpen,
  routeFromHash,
  toastMsg,
  toggleProjects,
  viewMode,
} from "./state/board";
import { connectSSE } from "./state/sse";
import { applyAppearance } from "./state/theme";

export default function App() {
  const [presenting, setPresenting] = createSignal(false);
  let presentationButton!: HTMLButtonElement;

  function closePresentation() {
    setPresenting(false);
    presentationButton.focus();
  }

  function togglePresentation() {
    if (presenting()) {
      closePresentation();
      return;
    }
    closePalette();
    closeSettings();
    closeTask();
    setPresenting(true);
  }

  onMount(() => {
    applyAppearance();
    void bootApp();
    const stopSSE = connectSSE();
    const onHash = () => routeFromHash();
    const onKey = (e: KeyboardEvent) => {
      if (presenting()) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (palOpen()) closePalette();
        else openPalette();
        return;
      }
      if (e.key === "/" && !inInput) {
        e.preventDefault();
        openPalette();
        return;
      }
      if (e.key === "Escape") {
        if (dialogOpen()) {
          closeDialog();
          return;
        }
        closePalette();
        closeSettings();
        closeTask();
      }
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      stopSSE();
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
    });
  });

  return (
    <>
      <nav class="rail" aria-label="Điều hướng">
        <button
          type="button"
          class={!presenting() && projOpen() ? "on" : ""}
          title="Dự án"
          onClick={() => {
            if (!presenting()) toggleProjects();
            else {
              setPresenting(false);
              if (!projOpen()) toggleProjects();
            }
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
          </svg>
        </button>

        <button type="button" ref={presentationButton} title="Trình chiếu" aria-label="Trình chiếu"
          aria-pressed={presenting()} classList={{ on: presenting() }} onClick={togglePresentation}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="13" rx="1" />
            <path d="M12 16v5m-4 0h8M8 7h8m-8 5h5" />
          </svg>
        </button>
        <div class="fill" />
      </nav>

      <Show when={!presenting()}><ProjectsSidebar /></Show>

      <div class="app" classList={{ "app-chat": !presenting() && viewMode() === "chat" }}>
        <Show when={!presenting()}><Header /></Show>
        <main>
          <Show when={presenting()} fallback={
            <Switch>
              <Match when={viewMode() === "board"}><Board /></Match>
              <Match when={viewMode() === "plans"}><PlansViewer /></Match>
              <Match when={viewMode() === "chat"}>
                <Show when={projId()} keyed>{(projectId) => <ProjectChat projectId={projectId} />}</Show>
              </Match>
            </Switch>
          }>
            <Presentation onClose={closePresentation} />
          </Show>
        </main>
      </div>

      <Show when={!presenting()}><ActivityBubble /></Show>
      <TaskDrawer />
      <SettingsDrawer />
      <Palette />
      <DiagramModal />
      <DialogModal />

      <div class={`toast ${toastMsg() ? "show" : ""}`} role="alert">
        {toastMsg()}
      </div>
    </>
  );
}
