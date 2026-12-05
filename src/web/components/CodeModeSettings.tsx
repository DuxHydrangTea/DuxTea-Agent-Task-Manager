import { For, Show, createEffect, createSignal } from "solid-js";
import { boardState, projId } from "../state/board";

type Scope = "read" | "draft" | "lifecycle";
type Credential = { id: string; agent: string; scopes: Scope[]; expires: number; revoked: boolean };
type Configuration = { enabled: boolean; exclusive: boolean; credentials: Credential[] };
type Proposal = { id: string; agent: string; version: number; status: string; expires: number;
  operations: Array<{ name: string; input: Record<string, unknown>; before: unknown }> };
type Run = { id: string; agent: string; state: string; calls: number; duration: number };
const [session, setSession] = createSignal("");
const labels: Record<string, string> = {
  pending: "Chờ duyệt", applied: "Đã áp dụng", rejected: "Đã từ chối", stale: "Dữ liệu đã thay đổi",
  expired: "Hết hạn", succeeded: "Thành công", failed: "Thất bại", queued: "Đang chờ",
  running: "Đang chạy", canceled: "Đã hủy", timed_out: "Quá thời gian",
  "draft.createTask": "Tạo task", "draft.patchTask": "Sửa task", "draft.updateChecklist": "Cập nhật checklist",
  "draft.addComment": "Thêm bình luận", "draft.moveTask": "Chuyển cột",
};
const date = (time: number) => new Date(time).toLocaleString("vi-VN");
const decisionIds = new Map<string, string>();

export function CodeModeSettings() {
  const [configuration, setConfiguration] = createSignal<Configuration>();
  const [proposals, setProposals] = createSignal<Proposal[]>([]);
  const [runs, setRuns] = createSignal<Run[]>([]);
  const [code, setCode] = createSignal("");
  const [agent, setAgent] = createSignal("");
  const [draft, setDraft] = createSignal(false);
  const [lifecycle, setLifecycle] = createSignal(false);
  const [issued, setIssued] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [syncWarning, setSyncWarning] = createSignal(false);
  const agents = () => boardState.members.filter((member) => member.agent);
  const selected = () => agent() || agents()[0]?.name || "";

  async function request<T>(pid: string, resource: string, data?: object): Promise<T> {
    const response = await fetch(`/api/p/${encodeURIComponent(pid)}/code-mode/${resource}`, {
      method: data === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(session() ? { authorization: `Bearer ${session()}` } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401 && resource !== "pair") setSession("");
      throw new Error(result.error?.message ?? "Không thể thực hiện yêu cầu.");
    }
    return result;
  }

  async function refresh(pid: string) {
    const [settings, history] = await Promise.all([
      request<Configuration>(pid, "settings"),
      request<{ proposals: Proposal[]; runs: Run[] }>(pid, "proposals"),
    ]);
    if (pid !== projId()) return;
    setConfiguration(settings);
    setProposals(history.proposals);
    setRuns(history.runs);
  }

  async function action(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await work(); }
    catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  createEffect(() => {
    const pid = projId();
    const token = session();
    setConfiguration(undefined);
    setProposals([]);
    setRuns([]);
    setIssued("");
    setSyncWarning(false);
    if (pid && token) void action(() => refresh(pid));
  });

  return (
    <>
      <section class="s-sec">
        <h3>Code Mode</h3>
        <Show when={session()} fallback={
          <form onSubmit={(event) => {
            event.preventDefault();
            const pid = projId();
            void action(async () => {
              const { token } = await request<{ token: string }>(pid, "pair", { code: code().trim() });
              setCode("");
              setSession(token);
            });
          }}>
            <p>Nhập mã ghép nối trong terminal chạy DuxTea.</p>
            <div class="field">
              <label for="code-mode-pair">Mã ghép nối</label>
              <input id="code-mode-pair" class="inp" type="password" autocomplete="off" required
                value={code()} onInput={(event) => setCode(event.currentTarget.value)} />
            </div>
            <button type="submit" class="btn" disabled={busy() || !code().trim()}>Ghép nối</button>
          </form>
        }>
          <Show when={configuration()} keyed>{(config) => (
            <>
              <label>
                <input type="checkbox" checked={config.enabled} disabled={busy()} onChange={(event) => {
                  const enabled = event.currentTarget.checked;
                  const pid = projId();
                  void action(async () => { await request(pid, "settings", { enabled }); await refresh(pid); });
                }} /> Bật Code Mode cho dự án
              </label>
              <button class="btn" type="button" disabled={busy()} onClick={() => void action(() => refresh(projId()))}>Làm mới</button>
              <button class="btn" type="button" disabled={busy()} onClick={() => {
                void action(async () => {
                  await request(projId(), "runner-check", {});
                  setMessage("Runner đã thực thi JavaScript thành công.");
                });
              }}>Kiểm tra runner</button>
              <Show when={config.enabled}>
                <div class="field">
                  <label>
                    <input type="checkbox" checked={config.exclusive} disabled={busy()} onChange={(event) => {
                      const exclusive = event.currentTarget.checked;
                      const pid = projId();
                      void action(async () => { await request(pid, "settings", { enabled: true, exclusive }); await refresh(pid); });
                    }} /> Chỉ dùng Code Mode cho agent
                  </label>
                  <small>Tắt lựa chọn này để kết nối lại qua endpoint MCP cũ.</small>
                </div>
                <div class="field">
                  <label for="code-mode-agent">Agent</label>
                  <select id="code-mode-agent" class="inp" value={selected()} onChange={(event) => setAgent(event.currentTarget.value)}>
                    <For each={agents()}>{(member) => <option value={member.name}>{member.name}</option>}</For>
                  </select>
                </div>
                <fieldset>
                  <legend>Quyền truy cập</legend>
                  <label><input type="checkbox" checked disabled /> Đọc bảng</label>
                  <label><input type="checkbox" checked={draft()} onChange={(event) => setDraft(event.currentTarget.checked)} /> Soạn đề xuất</label>
                  <label><input type="checkbox" checked={lifecycle()} onChange={(event) => setLifecycle(event.currentTarget.checked)} /> Vòng đời task</label>
                </fieldset>
                <button type="button" class="btn" disabled={busy() || !selected()} onClick={() => {
                  const scopes: Scope[] = ["read"];
                  if (draft()) scopes.push("draft");
                  if (lifecycle()) scopes.push("lifecycle");
                  const pid = projId();
                  void action(async () => {
                    const { token } = await request<{ token: string }>(pid, "credentials", { agent: selected(), scopes, ttlMinutes: 60 });
                    if (pid === projId()) setIssued(token);
                    await refresh(pid);
                  });
                }}>Cấp token 1 giờ</button>
                <Show when={issued()}>
                  <div class="field">
                    <label for="code-mode-issued">Token vừa cấp · sao chép để cấu hình client</label>
                    <input id="code-mode-issued" class="inp" readonly value={issued()} onFocus={(event) => event.currentTarget.select()} />
                  </div>
                </Show>
              </Show>
              <ul class="mcp-check-results">
                <For each={config.credentials}>{(item) => (
                  <li>
                    <strong>{item.agent}</strong> · {item.scopes.join(", ")} · {date(item.expires)}
                    <button type="button" class="btn" disabled={busy() || item.revoked} onClick={() => {
                      const pid = projId();
                      void action(async () => { await request(pid, `credentials/${item.id}/revoke`, {}); await refresh(pid); });
                    }}>{item.revoked ? "Đã thu hồi" : "Thu hồi"}</button>
                  </li>
                )}</For>
              </ul>
            </>
          )}</Show>
        </Show>
        <Show when={busy()}><p role="status">Đang xử lý…</p></Show>
        <Show when={message()}><p role="status">{message()}</p></Show>
        <Show when={syncWarning()}>
          <p role="status">Đã áp dụng vào bảng. Đồng bộ tệp dự án chưa hoàn tất.</p>
          <button type="button" class="btn" disabled={busy()} onClick={() => {
            void action(async () => {
              const { ok } = await request<{ ok: boolean }>(projId(), "sync-files", {});
              setSyncWarning(!ok);
              if (ok) setMessage("Đã đồng bộ tệp dự án.");
            });
          }}>Thử đồng bộ lại</button>
        </Show>
      </section>
      <Show when={configuration()}>
        <section class="s-sec">
          <h3>Đề xuất thay đổi</h3>
          <For each={proposals()} fallback={<p>Chưa có đề xuất.</p>}>{(proposal) => (
            <details>
              <summary>{proposal.agent} · {proposal.operations.length} thay đổi · {labels[proposal.status]}</summary>
              <p>Hết hạn lúc {date(proposal.expires)}</p>
              <ol>
                <For each={proposal.operations}>{(op) => (
                  <li>
                    <strong>{labels[op.name]} {String(op.input.id ?? "")}</strong>
                    <dl>
                      <Show when={op.before !== null}><dt>Hiện tại</dt><dd><pre class="code-mode-preview">{JSON.stringify(op.before, null, 2)}</pre></dd></Show>
                      <dt>Đề xuất</dt><dd><pre class="code-mode-preview">{JSON.stringify(op.input, null, 2)}</pre></dd>
                    </dl>
                  </li>
                )}</For>
              </ol>
              <Show when={proposal.status === "pending"}>
                <For each={["approve", "reject"] as const}>{(decision) => (
                  <button type="button" class="btn" disabled={busy()} onClick={() => {
                    const pid = projId();
                    const key = `${proposal.id}:${decision}`;
                    const requestId = decisionIds.get(key) ?? crypto.randomUUID();
                    decisionIds.set(key, requestId);
                    void action(async () => {
                      try {
                        const result = await request<{ warning?: string }>(pid, `proposals/${proposal.id}/decision`,
                          { decision, requestId, version: proposal.version });
                        if (result.warning) setSyncWarning(true);
                      } finally { await refresh(pid); }
                    });
                  }}>{decision === "approve" ? "Duyệt và áp dụng" : "Từ chối"}</button>
                )}</For>
              </Show>
            </details>
          )}</For>
        </section>
        <section class="s-sec">
          <h3>Lượt chạy gần đây</h3>
          <ul class="mcp-check-results">
            <For each={runs()} fallback={<li>Chưa có lượt chạy.</li>}>{(run) => (
              <li><strong>{run.agent}</strong> · {labels[run.state]} · {run.calls} lời gọi · {run.duration} ms</li>
            )}</For>
          </ul>
        </section>
      </Show>
    </>
  );
}
