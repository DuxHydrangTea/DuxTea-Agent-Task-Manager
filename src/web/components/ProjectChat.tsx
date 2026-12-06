import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { ProjectChatPage, ProjectChatTask, ProjectChatTurn } from "../../shared/types";
import { boardState, loadBoard, openTask, projects, projId, showToast } from "../state/board";
import { MarkdownView } from "./MarkdownView";

export function ProjectChat(props: { projectId: string }) {
  const endpoint = "/api/p/" + encodeURIComponent(props.projectId) + "/chat";
  const lifetime = new AbortController();
  const [turns, setTurns] = createStore<ProjectChatTurn[]>([]);
  const [draft, setDraft] = createSignal("");
  const [loading, setLoading] = createSignal(true);
  const [sending, setSending] = createSignal(false);
  const [approving, setApproving] = createSignal("");
  const [older, setOlder] = createSignal<number>();
  const [loadingOlder, setLoadingOlder] = createSignal(false);
  const [unavailable, setUnavailable] = createSignal("");
  const [error, setError] = createSignal("");
  const [historyError, setHistoryError] = createSignal("");
  const pending = () => turns.some((turn) => turn.state === "pending");
  const busy = () => loading() || sending() || pending();
  const projectName = () => projects().find((project) => project.id === props.projectId)?.name ?? props.projectId;
  let feed: HTMLDivElement | undefined;
  let composer: HTMLTextAreaElement | undefined;
  let refreshing = false;
  let retryRequest: { requestId: string; message: string } | undefined;

  onCleanup(() => lifetime.abort());

  function mergeTurns(incoming: ProjectChatTurn[]) {
    const byId = new Map(turns.map((turn) => [turn.id, turn]));
    for (const turn of incoming) {
      const previous = byId.get(turn.id);
      byId.set(turn.id, previous?.tasks.length && !turn.tasks.length
        ? { ...turn, tasks: previous.tasks, proposals: undefined }
        : turn);
    }
    setTurns(reconcile([...byId.values()].sort((a, b) => a.id - b.id)));
  }

  function atBottom() {
    return !feed || feed.scrollHeight - feed.clientHeight - feed.scrollTop < 50;
  }

  function followLatest() {
    queueMicrotask(() => {
      if (feed) feed.scrollTop = feed.scrollHeight;
    });
  }

  async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
      ...init, signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
    });
    const data = await res.json().catch(() => null) as (T & { error?: string }) | null;
    if (!res.ok || !data) throw new Error(data?.error || "Không kết nối được với Chat AI.");
    return data;
  }

  async function refresh() {
    if (refreshing || lifetime.signal.aborted) return;
    refreshing = true;
    try {
      const page = await request<ProjectChatPage>(endpoint);
      if (turns.length === 0) setOlder(page.older);
      const follow = atBottom();
      mergeTurns(page.turns);
      setUnavailable(page.unavailable ?? "");
      setHistoryError("");
      if (follow) followLatest();
    } catch (failure) {
      if (!lifetime.signal.aborted) setHistoryError((failure as Error).message);
    } finally {
      refreshing = false;
      setLoading(false);
    }
  }

  onMount(() => void refresh());

  createEffect(() => {
    if (!pending()) return;
    const timer = setInterval(() => void refresh(), 900);
    onCleanup(() => clearInterval(timer));
  });

  async function loadOlder(cursor: number) {
    setLoadingOlder(true);
    try {
      const page = await request<ProjectChatPage>(endpoint + "?before=" + cursor);
      const height = feed?.scrollHeight ?? 0;
      mergeTurns(page.turns);
      setOlder(page.older);
      setHistoryError("");
      queueMicrotask(() => {
        if (feed) feed.scrollTop += feed.scrollHeight - height;
      });
    } catch (failure) {
      if (!lifetime.signal.aborted) setHistoryError((failure as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send(previous?: ProjectChatTurn) {
    const message = previous?.message ?? draft().trim();
    if (!message || busy() || unavailable()) return;
    const payload = previous ? { requestId: previous.requestId, message } :
      retryRequest?.message === message ? retryRequest : { requestId: crypto.randomUUID(), message };
    setSending(true);
    setError("");
    try {
      const turn = await request<ProjectChatTurn>(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      mergeTurns([turn]);
      if (!previous && draft().trim() === message) setDraft("");
      retryRequest = undefined;
      followLatest();
    } catch (failure) {
      if (lifetime.signal.aborted) return;
      if (!previous) retryRequest = payload;
      setError((failure as Error).message);
      void refresh();
    } finally {
      setSending(false);
      if (!lifetime.signal.aborted) composer?.focus();
    }
  }

  async function revealTask(event: MouseEvent, task: ProjectChatTask) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await loadBoard();
      if (lifetime.signal.aborted || projId() !== props.projectId) return;
      if (boardState.tasks.some((entry) => entry.id === task.id)) openTask(task.id);
      else showToast("Task " + task.id + " không còn trên bảng.");
    } catch {
      showToast("Không mở được task " + task.id + ".");
    }
  }

  async function approve(turn: ProjectChatTurn) {
    if (approving()) return;
    setApproving(turn.requestId);
    setError("");
    try {
      const updated = await request<ProjectChatTurn>(endpoint + "/" + encodeURIComponent(turn.requestId) + "/approve", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      mergeTurns([updated]);
      followLatest();
    } catch (failure) {
      if (!lifetime.signal.aborted) setError((failure as Error).message);
    } finally {
      setApproving("");
    }
  }

  return (
    <section class="project-chat" aria-labelledby="project-chat-title">
      <div class="project-chat-head">
        <h1 id="project-chat-title">Chat AI</h1>
        <span>{projectName()}</span>
      </div>
      <div class="project-chat-feed" ref={feed} role="log" aria-label="Hội thoại với DeepSeek">
        <Show when={older()}>
          {(cursor) => (
            <button class="ctl project-chat-older" type="button" disabled={loadingOlder()} onClick={() => void loadOlder(cursor())}>
              {loadingOlder() ? "Đang tải…" : "Xem tin nhắn trước"}
            </button>
          )}
        </Show>
        <Show when={loading()}>
          <p role="status" class="project-chat-note">Đang tải hội thoại…</p>
        </Show>
        <Show when={!loading() && turns.length === 0 && !historyError()}>
          <div class="project-chat-empty">
            <h2>Bạn muốn giao việc gì?</h2>
            <p>Trao đổi với DeepSeek, xem đề xuất và duyệt để thêm task lên bảng.</p>
            <button type="button" class="ctl" onClick={() => {
              setDraft("Tạo task thêm bộ lọc theo người phụ trách. Người dùng cần chọn một người hoặc xem các task chưa giao.");
              composer?.focus();
            }}>
              Dùng yêu cầu mẫu
            </button>
          </div>
        </Show>
        <For each={turns}>
          {(turn) => (
            <article class="project-chat-turn">
              <div class="project-chat-user">
                <strong>Bạn</strong>
                <p>{turn.message}</p>
              </div>
              <div class="project-chat-reply">
                <strong>DeepSeek</strong>
                <Show when={turn.reply}><MarkdownView text={turn.reply!} /></Show>
                <Show when={turn.proposals?.length && !turn.tasks.length}>
                  <div class="project-chat-proposals">
                    <For each={turn.proposals}>
                      {(proposal) => (
                        <details open class="project-chat-proposal">
                          <summary>{proposal.title}</summary>
                          <MarkdownView text={proposal.description} />
                          <strong>Tiêu chí hoàn thành</strong>
                          <ul><For each={proposal.acceptance}>{(criterion) => <li>{criterion}</li>}</For></ul>
                          <strong>Checklist</strong>
                          <ul><For each={proposal.checklist}>{(item) => <li>{item}</li>}</For></ul>
                        </details>
                      )}
                    </For>
                    <button type="button" class="btn" disabled={Boolean(approving())} onClick={() => void approve(turn)}>
                      {approving() === turn.requestId ? "Đang tạo task…" : "Duyệt đề xuất và tạo task"}
                    </button>
                  </div>
                </Show>
                <Show when={turn.tasks.length}>
                  <ul class="project-chat-tasks">
                    <For each={turn.tasks}>
                      {(task) => (
                        <li>
                          <a href={"#" + encodeURIComponent(props.projectId) + "/chat/" + encodeURIComponent(task.id)}
                            onClick={(event) => void revealTask(event, task)}>
                            <code>{task.id}</code><span>{task.title}</span>
                          </a>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <Show when={turn.state === "pending"}>
                  <p role="status" class="project-chat-note">Đang trả lời…</p>
                </Show>
                <Show when={turn.error}>
                  <p role="alert" class="project-chat-note">{turn.error}</p>
                  <Show when={!turn.tasks.length && !turn.proposals?.length && turns.at(-1)?.id === turn.id}>
                    <button class="ctl" type="button" disabled={busy() || Boolean(unavailable())} onClick={() => void send(turn)}>Gửi lại</button>
                  </Show>
                </Show>
              </div>
            </article>
          )}
        </For>
      </div>
      <form class="project-chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <Show when={historyError()}>
          <div class="project-chat-feedback" role="alert">
            <span>{historyError()}</span>
            <button type="button" class="ctl" onClick={() => void refresh()}>Tải lại hội thoại</button>
          </div>
        </Show>
        <Show when={error() || unavailable()}>
          <div class="project-chat-feedback" role="status">
            <span>{error() || unavailable()}</span>
            <Show when={unavailable()}>
              <button type="button" class="ctl" onClick={() => void refresh()}>Kiểm tra lại</button>
            </Show>
          </div>
        </Show>
        <textarea class="inp" ref={composer} aria-label="Tin nhắn cho DeepSeek" rows={2}
          maxLength={5000} placeholder="Nhập yêu cầu cho dự án…" value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              void send();
            }
          }} />
        <button class="btn" type="submit" disabled={busy() || Boolean(unavailable()) || !draft().trim()}>
          {sending() ? "Đang gửi…" : "Gửi"}
        </button>
      </form>
    </section>
  );
}
