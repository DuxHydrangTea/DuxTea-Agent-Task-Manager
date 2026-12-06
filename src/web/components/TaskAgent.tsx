import { For, Show, createEffect, createResource, createSignal, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { AgentRun, AgentTaskStatus, Task } from "../../shared/types";
import { boardState, loadBoard, postJson, projId } from "../state/board";

const stepStatus = { running: "Đang chạy", succeeded: "Hoàn tất", failed: "Lỗi", stopped: "Đã dừng" };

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
  const [stopping, setStopping] = createSignal(false);
  const [error, setError] = createSignal("");
  const [reconnecting, setReconnecting] = createSignal(false);
  const [live, setLive] = createStore<{ run?: AgentRun | null }>({});
  const current = () => status.latest;
  const run = () => live.run === undefined ? current()?.run : live.run;
  const running = () => starting() || run()?.state === "running";
  const detail = () => error() || (running() && reconnecting() ? "Đang kết nối lại nhật ký…" : run()?.detail || current()?.unavailable);
  let timeline: HTMLOListElement | undefined;
  let following = true;

  function followLatest() {
    queueMicrotask(() => {
      if (following && timeline) timeline.scrollTop = timeline.scrollHeight;
    });
  }

  function showRun(next: AgentRun | null) {
    const previous = live.run;
    if (next && previous && next.startedAt < previous.startedAt) return;
    if (next?.startedAt === previous?.startedAt && previous && previous.state !== "running" && next?.state === "running") return;
    if (previous?.startedAt !== next?.startedAt) {
      following = true;
      setLive("run", next);
    } else {
      setLive("run", reconcile(next));
    }
    followLatest();
  }

  createEffect(() => {
    const events = new EventSource(url() + "/events");
    events.onopen = () => setReconnecting(false);
    events.onerror = () => setReconnecting(true);
    events.onmessage = (event) => showRun(JSON.parse(event.data) as AgentRun | null);
    onCleanup(() => events.close());
  });

  async function start() {
    setStarting(true);
    setError("");
    try {
      const started = await postJson<AgentTaskStatus>(url());
      // An SSE update can arrive before the POST response.
      if (started.run && live.run?.startedAt !== started.run.startedAt) showRun(started.run);
      mutate(started);
      void loadBoard();
    } catch (failure) {
      setError((failure as Error).message);
      void refetch();
    } finally {
      setStarting(false);
    }
  }

  async function stop(startedAt: number) {
    setStopping(true);
    setError("");
    try {
      const updated = await postJson<AgentTaskStatus>(url() + "/stop", { startedAt });
      if (updated.run) showRun(updated.run);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setStopping(false);
    }
  }

  return (
    <div>
      <div class="task-agent">
        <button class="btn" type="button"
          disabled={!current() || running() || Boolean(current()?.unavailable)}
          onClick={() => void start()}>
          {running() ? "Agent đang chạy…" : run()?.state === "stopped" ? "Tiếp tục" : "Chạy agent"}
        </button>
        <Show when={run()?.state === "running"}>
          <button class="ctl" type="button" disabled={stopping() || run()?.detail === "Đang dừng phiên…"}
            onClick={() => void stop(run()!.startedAt)}>
            {stopping() || run()?.detail === "Đang dừng phiên…" ? "Đang dừng…" : "Dừng"}
          </button>
        </Show>
        <Show when={detail()}>
          <span role="status">{detail()}</span>
        </Show>
      </div>
      <Show when={run()}>
        {(session) => (
          <details class="task-agent-log" open onToggle={followLatest}>
            <summary>Chi tiết phiên agent</summary>
            <Show when={session().omittedSteps}>
              <p class="task-agent-log-note">Đã rút gọn {session().omittedSteps} bước đầu.</p>
            </Show>
            <Show when={session().steps.length > 0} fallback={<p class="task-agent-log-note">Đang chờ bước đầu tiên…</p>}>
              <ol class="task-agent-steps" ref={timeline} tabIndex={0} aria-label="Nhật ký phiên agent" onScroll={(event) => {
                const list = event.currentTarget;
                following = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
              }}>
                <For each={session().steps}>
                  {(step) => (
                    <li>
                      <div class="task-agent-step-header">
                        <strong>{step.label}</strong>
                        <span>{step.exitCode === undefined ? stepStatus[step.state] : "Mã thoát " + step.exitCode}</span>
                      </div>
                      <Show when={step.input}><code>{step.input}</code></Show>
                      <Show when={step.command}><code>{step.command}</code></Show>
                      <Show when={step.stdout}><div class="task-agent-console"><span>stdout</span><pre>{step.stdout}</pre></div></Show>
                      <Show when={step.stderr}><div class="task-agent-console"><span>stderr</span><pre>{step.stderr}</pre></div></Show>
                      <Show when={step.output}>
                        <Show when={step.kind === "model" || step.state === "failed" || step.command} fallback={
                          <details><summary>Kết quả công cụ</summary><pre>{step.output}</pre></details>
                        }>
                          <pre>{step.output}</pre>
                        </Show>
                      </Show>
                    </li>
                  )}
                </For>
              </ol>
            </Show>
          </details>
        )}
      </Show>
    </div>
  );
}
