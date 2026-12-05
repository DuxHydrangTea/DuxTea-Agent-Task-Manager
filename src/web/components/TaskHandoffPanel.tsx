import { createEffect, createResource, createSignal, For, Show } from "solid-js";
import type { HandoffGit, HandoffHistory, HandoffState, HandoffSummary, Task } from "../../shared/types";
import { boardState, loadBoard, projId, showToast } from "../state/board";
import { openConfirm } from "./DialogModal";
import { MarkdownView } from "./MarkdownView";

export const handoffLabels: Record<HandoffState, string> = {
  legacy: "Bàn giao task", pending: "Chờ xác nhận bàn giao", ready: "Sẵn sàng tiếp tục",
  active: "Đã tiếp tục", inactive: "Đã rời luồng thực thi",
};

const actions = {
  "handoff opened": "Mở bàn giao", "handoff confirmed": "Xác nhận bàn giao", "handoff canceled": "Trả lại agent cũ",
  "handoff resumed": "Tiếp tục công việc", "handoff finished": "Hoàn thành công việc", "handoff closed": "Đóng task",
  "handoff revoked": "Thu hồi phiên", "handoff reopened": "Mở lại task",
} as const;

interface HandoffDetail {
  handoff: HandoffSummary;
  history: HandoffHistory[];
  git: HandoffGit;
}

type Action = "recover" | "confirm" | "cancel" | "close";

async function readDetail(url: string): Promise<HandoffDetail> {
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Không tải được thông tin bàn giao.");
  return body;
}

export function TaskHandoffPanel(props: { task: Task }) {
  const summary = () => props.task.handoff;
  const revision = () => summary()?.revision ?? 0;
  const state = () => summary()?.state ?? "legacy";
  const url = () => `/api/p/${encodeURIComponent(projId())}/tasks/${encodeURIComponent(props.task.id)}/handoff`;
  const agents = () => boardState.members.filter((m) => m.agent).map((m) => m.name);
  const [expanded, setExpanded] = createSignal(Boolean(summary()));
  const [selected, setSelected] = createSignal("");
  const [note, setNote] = createSignal("");
  const [stopped, setStopped] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [feedback, setFeedback] = createSignal<{ message: string; error: boolean }>();
  const target = () => [selected(), summary()?.target ?? ""].find((name) => agents().includes(name)) ?? "";
  const [detail, { refetch }] = createResource(
    () => expanded() ? { url: url(), revision: revision() } : false,
    (source) => readDetail(source.url),
  );
  let attempt: { url: string; body: string; id: string } | undefined;
  let pathField: HTMLInputElement | undefined;
  let heading: HTMLElement | undefined;

  createEffect(() => {
    revision();
    setStopped(false);
  });

  async function copyPath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      showToast("Đã sao chép đường dẫn worktree.");
    } catch {
      pathField?.focus();
      pathField?.select();
      showToast("Đã chọn đường dẫn. Dùng phím tắt sao chép.");
    }
  }

  async function submit(action: Action, trigger: HTMLButtonElement) {
    if (busy()) return;
    const requestURL = url();
    const expectedRevision = revision();
    const payload = {
      action, expectedRevision, stopped: stopped(),
      ...(action === "confirm" ? { target: target() } : {}),
      ...(action === "recover" ? { note: note() } : {}),
      ...(action === "close" ? { reason: note() } : {}),
    };
    if (action === "close") {
      setBusy(true);
      const ok = await openConfirm({ title: "Đóng task bàn giao?", message: note(), confirmText: "Đóng task", danger: true });
      setBusy(false);
      trigger.focus();
      if (!ok || requestURL !== url()) return;
    }
    const body = JSON.stringify(payload);
    if (attempt?.url !== requestURL || attempt.body !== body) attempt = { url: requestURL, body, id: crypto.randomUUID() };
    setBusy(true);
    setFeedback(undefined);
    try {
      const response = await fetch(requestURL, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId: attempt.id }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json();
      if (requestURL !== url()) return;
      if (!response.ok) {
        setFeedback({ message: result.error || "Không lưu được yêu cầu bàn giao.", error: true });
        await loadBoard();
        void refetch();
        return;
      }
      setFeedback({ message: handoffLabels[result.state as HandoffState], error: false });
      setNote("");
      setSelected("");
      setStopped(false);
      attempt = undefined;
      await loadBoard();
      void refetch();
      heading?.focus();
    } catch {
      if (requestURL === url()) setFeedback({ message: "Mất kết nối khi lưu. Thử lại cùng thông tin.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details class="handoff-panel git-box" open={expanded()} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary ref={heading}><strong>{handoffLabels[state()]}</strong></summary>
      <div class="handoff-content">
        <Show when={detail.loading}><small role="status">Đang kiểm tra thông tin bàn giao…</small></Show>
        <Show when={detail.error}><small role="alert">Không tải được chi tiết. <button type="button" class="btn" onClick={() => void refetch()}>Thử lại</button></small></Show>
        <Show when={summary()?.snapshot}>
          {(snapshot) => (
            <>
              <p>{summary()?.from ?? snapshot().from} → {summary()?.target || "Chưa chọn người nhận"}</p>
              <small>{snapshot().source === "agent" ? "Agent" : "Điều phối viên"} · {snapshot().by} · {new Date(snapshot().time).toLocaleString("vi-VN")}</small>
              <MarkdownView text={snapshot().note} />
              <p>Checklist lúc bàn giao · {snapshot().remaining.length} mục còn lại</p>
              <Show when={snapshot().remaining.length > 0}>
                <ul><For each={snapshot().remaining}>{(item) => <li>{item}</li>}</For></ul>
              </Show>
            </>
          )}
        </Show>
        <p>Checklist hiện tại · {props.task.checklist.filter((item) => !item.done).length} mục còn lại</p>
        <Show when={detail.state === "ready" && detail()?.git ? detail()!.git : undefined}>
          {(git) => (
            <div class="handoff-git">
              <Show when={git().mode === "worktree"} fallback={<small>Task không có worktree được chỉ định.</small>}>
                <small>Nhánh {git().branch || "chưa xác định"} · HEAD <code>{git().head?.slice(0, 12) ?? "chưa xác định"}</code></small>
                <Show when={state() === "ready" && git().head && git().head !== summary()?.snapshot?.git.head}>
                  <small role="status">HEAD đã thay đổi kể từ lần xác nhận. Kiểm tra lại trước khi tiếp tục.</small>
                </Show>
                <Show when={git().dirty}><small>Worktree có thay đổi chưa commit.</small></Show>
                <Show when={git().issue}><small role="alert">{git().issue}</small></Show>
                <Show when={!git().issue && git().path}>
                  {(path) => (
                    <div class="worktree-path">
                      <input aria-label="Đường dẫn worktree" class="inp" readonly ref={pathField} value={path()} />
                      <button type="button" class="btn" onClick={() => void copyPath(path())}>Sao chép</button>
                    </div>
                  )}
                </Show>
              </Show>
            </div>
          )}
        </Show>
        <Show when={state() === "pending" || state() === "ready"}>
          <label for="handoff-recipient">Agent tiếp tục</label>
          <select id="handoff-recipient" class="inp" value={target()} onChange={(e) => setSelected(e.currentTarget.value)}>
            <option value="">Chọn agent</option>
            <For each={agents()}>{(agent) => <option value={agent}>{agent}</option>}</For>
          </select>
        </Show>
        <Show when={state() !== "inactive"}>
          <label for="handoff-note">{state() === "legacy" || state() === "active" ? "Lý do gián đoạn và ghi chú" : "Lý do nếu đóng task"}</label>
          <textarea id="handoff-note" class="inp" rows={3} value={note()} onInput={(e) => setNote(e.currentTarget.value)} />
        </Show>
        <Show when={state() === "pending" || state() === "ready" || state() === "active"}>
          <label class="handoff-ack">
            <input type="checkbox" checked={stopped()} onChange={(e) => setStopped(e.currentTarget.checked)} />
            Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa
          </label>
        </Show>
        <div class="handoff-actions">
          <Show when={state() === "legacy" || state() === "active"}>
            <button type="button" class="btn" disabled={busy() || !note().trim()} onClick={(e) => void submit("recover", e.currentTarget)}>
              Bàn giao khi agent gián đoạn
            </button>
          </Show>
          <Show when={state() === "pending" || state() === "ready"}>
            <button type="button" class="btn" disabled={busy() || !stopped() || !target()} onClick={(e) => void submit("confirm", e.currentTarget)}>
              {state() === "ready" ? "Xác nhận lại" : "Xác nhận bàn giao"}
            </button>
            <button type="button" class="btn" disabled={busy() || !stopped() || !agents().includes(summary()?.from ?? "")} onClick={(e) => void submit("cancel", e.currentTarget)}>
              Trả lại agent cũ
            </button>
          </Show>
          <Show when={state() === "pending" || state() === "ready" || state() === "active"}>
            <button type="button" class="btn" disabled={busy() || !stopped() || !note().trim()} onClick={(e) => void submit("close", e.currentTarget)}>
              Đóng task
            </button>
          </Show>
        </div>
        <Show when={busy()}><small role="status">Đang lưu…</small></Show>
        <Show when={feedback()}>
          {(result) => <small role={result().error ? "alert" : "status"}>{result().message}</small>}
        </Show>
        <Show when={detail.state === "ready" && detail()?.history.length}>
          <details>
            <summary>Lịch sử bàn giao</summary>
            <ol>
              <For each={detail()?.history}>
                {(entry) => (
                  <li>
                    <strong>{actions[entry.action as keyof typeof actions] ?? entry.action}</strong>
                    <small>{entry.by}{entry.target ? ` → ${entry.target}` : ""} · {new Date(entry.time).toLocaleString("vi-VN")}</small>
                    <Show when={entry.action === "handoff opened" && entry.snapshot?.note}>
                      {(text) => <MarkdownView text={text()} />}
                    </Show>
                    <Show when={entry.reason}><MarkdownView text={entry.reason!} /></Show>
                  </li>
                )}
              </For>
            </ol>
          </details>
        </Show>
      </div>
    </details>
  );
}
