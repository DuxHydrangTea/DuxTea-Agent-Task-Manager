import { Show, onCleanup, onMount } from "solid-js";
import { ActivitySide } from "./components/ActivitySide";
import { Board } from "./components/Board";
import { DiagramModal } from "./components/DiagramModal";
import { DialogModal, closeDialog, dialogOpen } from "./components/DialogModal";
import { Header } from "./components/Header";
import { Palette, closePalette, openPalette, palOpen } from "./components/Palette";
import { PlansViewer } from "./components/PlansViewer";
import { ProjectsSidebar } from "./components/ProjectsSidebar";
import { SettingsDrawer, closeSettings } from "./components/SettingsDrawer";
import { TaskDrawer } from "./components/TaskDrawer";
import {
  bootApp,
  closeTask,
  projOpen,
  routeFromHash,
  toastMsg,
  toggleProjects,
  viewMode,
} from "./state/board";
import { connectSSE, sideOpen, toggleSide } from "./state/sse";
import { applyAppearance } from "./state/theme";

export default function App() {
  onMount(() => {
    applyAppearance();
    void bootApp();
    const stopSSE = connectSSE();
    const onHash = () => routeFromHash();
    const onKey = (e: KeyboardEvent) => {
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
          class={projOpen() ? "on" : ""}
          title="Dự án"
          onClick={() => toggleProjects()}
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

        <button
          type="button"
          class={sideOpen() ? "on" : ""}
          title="Hoạt động & MCP"
          onClick={() => toggleSide()}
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
            <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
          </svg>
        </button>

        <div class="fill" />
      </nav>

      <ProjectsSidebar />

      <div class="app">
        <Header />
        <main>
          <Show when={viewMode() === "board"} fallback={<PlansViewer />}>
            <Board />
          </Show>
          <ActivitySide />
        </main>
      </div>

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
