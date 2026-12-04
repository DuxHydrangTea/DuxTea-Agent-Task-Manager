import { onCleanup, onMount } from "solid-js";
import { ActivitySide } from "./components/ActivitySide";
import { Board } from "./components/Board";
import { DiagramModal } from "./components/DiagramModal";
import { Header } from "./components/Header";
import { ProjectsSidebar } from "./components/ProjectsSidebar";
import { TaskDrawer } from "./components/TaskDrawer";
import { bootApp, closeTask, projOpen, routeFromHash, toastMsg, toggleProjects } from "./state/board";
import { connectSSE, sideOpen, toggleSide } from "./state/sse";

export default function App() {
  onMount(() => {
    void bootApp();
    const stopSSE = connectSSE();
    const onHash = () => routeFromHash();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTask();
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
      <nav class="rail" aria-label="Navigation">
        <button
          type="button"
          class={projOpen() ? "on" : ""}
          title="Projects"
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
          title="Activity & MCP"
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
          <Board />
          <ActivitySide />
        </main>
      </div>

      <TaskDrawer />
      <DiagramModal />

      <div class={`toast ${toastMsg() ? "show" : ""}`} role="alert">
        {toastMsg()}
      </div>
    </>
  );
}
