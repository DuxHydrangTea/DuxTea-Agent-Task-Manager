import { Show, createEffect, createResource, createSignal, onCleanup } from "solid-js";
import type { AgentTaskStatus, Task } from "../../shared/types";
import { boardState, loadBoard, postJson, projId } from "../state/board";

export function TaskAgent(props: { task: Task }) {
  const unavailableStatus = "Không đọc được trạng thái agent.";
  const url = () => "/api/p/" + encodeURIComponent(projId()) + "/tasks/" + encodeURIComponent(props.task.id) + "/agent";
  const [status, { mutate, refetch }] = createResource(
    () => ({ url: url(), updated: props.task.updated, permissions: boardState.settings.perms }),
    async ({ url }) => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error();
        return await response.json() as AgentTaskStatus;
      } catch {
        return { unavailable: unavailableStatus };
      }
    },
  );
  const [starting, setStarting] = createSignal(false);
  const [error, setError] = createSignal("");
  const current = () => status.latest;
  const running = () => starting() || current()?.run?.state === "running";
  const detail = () => error() || current()?.run?.detail || current()?.unavailable;

  createEffect(() => {
    if (current()?.run?.state !== "running" && current()?.unavailable !== unavailableStatus) return;
    const timer = setInterval(() => {
      if (!status.loading) void refetch();
    }, 1300);
    onCleanup(() => clearInterval(timer));
  });

  async function start() {
    setStarting(true);
    setError("");
    try {
      mutate(await postJson<AgentTaskStatus>(url()));
      void loadBoard();
    } catch (failure) {
      setError((failure as Error).message);
      void refetch();
    } finally {
      setStarting(false);
    }
  }

  return (
    <div class="task-agent">
      <button class="btn" type="button"
        disabled={!current() || running() || Boolean(current()?.unavailable)}
        onClick={() => void start()}>
        {running() ? "Agent đang chạy…" : "Chạy agent"}
      </button>
      <Show when={detail()}>
        <span role="status">{detail()}</span>
      </Show>
    </div>
  );
}
