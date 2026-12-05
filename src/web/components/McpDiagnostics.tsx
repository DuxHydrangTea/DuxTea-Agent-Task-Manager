import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { NAME_RE } from "../../shared/constants";
import {
  mcpDiagnosticStages,
  mcpDiagnosticURL,
  runMcpDiagnostics,
  type McpDiagnosticResult,
  type McpDiagnosticStage,
} from "../lib/mcp-diagnostics";
import { relativeActivityTime } from "../lib/vi";
import { boardState, loadBoard, projId } from "../state/board";
import { isActorLive } from "../state/motion";
import { Avatar } from "./Icon";

const labels = { health: "Backend", initialize: "Bắt tay MCP", tools: "Danh sách công cụ" };

export function McpDiagnostics() {
  const agents = createMemo(() => boardState.members.filter((member) => member.agent));
  const [agent, setAgent] = createSignal(agents()[0]?.name ?? "");
  const [now, setNow] = createSignal(Date.now());
  const selectedAgent = () => agent().trim().toLowerCase();
  const valid = () => Boolean(projId()) && NAME_RE.test(selectedAgent());
  const endpoint = createMemo(() => mcpDiagnosticURL(window.location.origin, projId(), selectedAgent()));
  const [results, setResults] = createSignal<Partial<Record<McpDiagnosticStage, McpDiagnosticResult>>>({});
  const [running, setRunning] = createSignal(false);
  let request: AbortController | undefined;

  createEffect(() => {
    endpoint();
    request?.abort();
    request = undefined;
    setResults({});
    setRunning(false);
  });
  onCleanup(() => request?.abort());
  onMount(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    onCleanup(() => clearInterval(timer));
  });

  async function check() {
    if (!valid() || running()) return;
    const controller = new AbortController();
    request = controller;
    setResults({});
    setRunning(true);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      await runMcpDiagnostics(endpoint(), signal, (stage, result) => {
        if (!controller.signal.aborted) setResults((previous) => ({ ...previous, [stage]: result }));
      });
      if (!controller.signal.aborted && results().initialize?.ok) {
        void loadBoard().catch(() => {});
      }
    } finally {
      if (request === controller) setRunning(false);
    }
  }

  return (
    <section class="s-sec">
      <h3>Kết nối MCP</h3>
      <p>Kiểm tra endpoint của bảng hiện tại. Phép thử có thể đăng ký agent mới và cập nhật thời điểm kết nối của agent.</p>
      <div class="field">
        <label for="mcp-agent">Tên agent</label>
        <input id="mcp-agent" class="inp" value={agent()} list="mcp-agents"
          placeholder="codex" onInput={(e) => setAgent(e.currentTarget.value)} />
        <datalist id="mcp-agents">
          <For each={agents()}>{(member) => <option value={member.name} />}</For>
        </datalist>
      </div>
      <Show when={agent() && !NAME_RE.test(selectedAgent())}>
        <small>Tên agent cần bắt đầu bằng chữ hoặc số và chỉ dùng chữ, số, dấu gạch ngang hoặc gạch dưới (tối đa 32 ký tự).</small>
      </Show>
      <div class="field">
        <label for="mcp-url">Endpoint của {projId()}</label>
        <input id="mcp-url" class="inp" readonly value={valid() ? endpoint().href
          : `${window.location.origin}/mcp?agent=<name>&project=${encodeURIComponent(projId())}`}
          onFocus={(e) => e.currentTarget.select()} />
      </div>
      <button type="button" class="btn" disabled={!valid() || running()} onClick={() => void check()}>
        {running() ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
      </button>
      <ul class="mcp-check-results" aria-live="polite">
        <For each={mcpDiagnosticStages}>
          {(stage) => {
            const result = () => results()[stage];
            const statusText = () => {
              const item = result();
              if (item) return `${item.ok ? "Đạt" : "Lỗi"} · ${item.detail}`;
              if (Object.values(results()).some((entry) => entry?.ok === false)) return "Bỏ qua";
              return running() ? "Đang chờ" : "Chưa chạy";
            };
            return (
              <li>
                <strong>{labels[stage]}</strong>
                <span>{statusText()}</span>
              </li>
            );
          }}
        </For>
      </ul>
      <h4>Agent và trạng thái kết nối</h4>
      <ul class="mcp-agents">
        <For each={agents()} fallback={<li>Chưa có agent nào.</li>}>
          {(member) => {
            const seen = () => boardState.seen[member.name];
            const live = () => isActorLive(member.name, boardState.seen, now());
            return (
              <li>
                <span class="av-wrap" classList={{ live: live() }} style={{ "--ac": member.color || "var(--accent)" }}>
                  <Avatar name={member.name} member={member} />
                </span>
                <div>
                  <strong>{member.name}</strong>
                  <small>{seen() ? `${live() ? "Đang hoạt động" : "Lần cuối"} · ${relativeActivityTime(seen(), now())}` : "Chưa kết nối"}</small>
                </div>
              </li>
            );
          }}
        </For>
      </ul>
    </section>
  );
}
