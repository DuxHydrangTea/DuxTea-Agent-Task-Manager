import { createSignal } from "solid-js";
import { loadBoard, loadProjects, projId } from "./board";
import { recordRemoteEvent, type SSEEventMeta } from "./motion";

const [sseOnline, setSseOnline] = createSignal<boolean | null>(null);
const [sideOpen, setSideOpen] = createSignal<boolean>(true);

export function toggleSide(on = !sideOpen()) {
  setSideOpen(on);
}

/**
 * Connects to GET /api/events and refreshes the active board or project list
 * whenever matching server events arrive.
 */
export function connectSSE(): () => void {
  const es = new EventSource("/api/events");
  let projTimer: ReturnType<typeof setTimeout> | undefined;

  const scheduleProjects = () => {
    clearTimeout(projTimer);
    projTimer = setTimeout(() => {
      void loadProjects();
    }, 350);
  };

  es.onopen = () => setSseOnline(true);
  es.onerror = () => setSseOnline(false);

  es.onmessage = (ev) => {
    setSseOnline(true);
    try {
      const msg = JSON.parse(ev.data) as Partial<SSEEventMeta>;
      if (msg.who && msg.action) {
        recordRemoteEvent({
          project: msg.project,
          who: msg.who,
          via: msg.via ?? "mcp",
          action: msg.action,
          taskId: msg.taskId,
          detail: msg.detail,
          t: msg.t ?? Date.now(),
        });
      }
      if (!msg.project) {
        void loadProjects();
        void loadBoard();
        return;
      }
      if (msg.project === projId()) {
        void loadBoard();
      }
      scheduleProjects();
    } catch {
      void loadBoard();
    }
  };

  return () => {
    clearTimeout(projTimer);
    es.close();
  };
}

export { sideOpen, sseOnline };
