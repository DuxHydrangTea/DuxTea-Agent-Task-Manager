import { For, Show, createResource } from "solid-js";
import type { TaskWorktreeStatus } from "../../shared/types";
import { projId, showToast } from "../state/board";

async function getWorktrees(project: string): Promise<TaskWorktreeStatus[]> {
  const response = await fetch(`/api/p/${encodeURIComponent(project)}/worktrees`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Không thể đọc danh sách worktree.");
  return body;
}

export function WorktreeDashboard(props: { openTask: (id: string) => void }) {
  const [items, { refetch }] = createResource(() => projId() || false, getWorktrees);

  return (
    <section class="s-sec">
      <div class="worktree-header">
        <h3>Git worktree</h3>
        <button type="button" class="btn" disabled={items.loading} onClick={() => void refetch()}>
          Làm mới
        </button>
      </div>
      <Show when={items.loading}><p role="status">Đang kiểm tra worktree…</p></Show>
      <Show when={items.error}><p role="alert">{items.error.message}</p></Show>
      <Show when={!items.loading && !items.error}>
        <For each={items()} fallback={<p>Chưa có task nào được gắn worktree.</p>}>
          {(item) => {
            let pathInput: HTMLInputElement | undefined;
            async function copyPath() {
              try {
                await navigator.clipboard.writeText(item.path);
                showToast("Đã sao chép đường dẫn worktree.");
              } catch {
                pathInput?.focus();
                pathInput?.select();
                showToast("Đã chọn đường dẫn. Dùng phím tắt sao chép.");
              }
            }
            return (
              <article class="git-box worktree-item">
                <button type="button" class="btn" onClick={() => props.openTask(item.taskId)}>
                  {item.taskId} · {item.title}
                </button>
                <Show when={item.branch}><code>{item.branch}</code></Show>
                <div class="worktree-path">
                  <input class="inp" aria-label={`Đường dẫn worktree của ${item.taskId}`} readonly value={item.path} ref={pathInput} />
                  <button type="button" class="btn" onClick={() => void copyPath()}>Sao chép</button>
                </div>
                <small>{item.blocker || "Git không phát hiện trở ngại khi dọn."}</small>
              </article>
            );
          }}
        </For>
      </Show>
    </section>
  );
}
