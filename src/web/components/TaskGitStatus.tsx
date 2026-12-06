import { Show } from "solid-js";
import { createStore } from "solid-js/store";
import type { Task, TaskGitStatus } from "../../shared/types";
import { projId } from "../state/board";

const [checks, setChecks] = createStore<Record<string, {
  loading?: boolean;
  result?: TaskGitStatus;
  error?: string;
}>>({});

const problems = {
  no_branch: "Task chưa có nhánh Git",
  no_repo: "Không mở được repo Git",
  missing_branch: "Không tìm thấy nhánh Git",
};

export function TaskGitStatusView(props: { task: Task; compact?: boolean }) {
  const key = () => JSON.stringify([projId(), props.task.id, props.task.branch]);
  const check = () => checks[key()];
  const result = () => check()?.result;

  async function refresh() {
    const requestKey = key();
    const url = `/api/p/${encodeURIComponent(projId())}/tasks/${encodeURIComponent(props.task.id)}/git`;
    setChecks(requestKey, { loading: true, result: undefined, error: undefined });
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không thể đọc trạng thái Git.");
      setChecks(requestKey, { loading: false, result: data });
    } catch (err) {
      setChecks(requestKey, {
        loading: false,
        error: err instanceof Error ? err.message : "Không thể đọc trạng thái Git.",
      });
    }
  }

  const gitSummary = () => {
    const data = result();
    if (!data) return "Kiểm tra Git";
    if (data.problem) return problems[data.problem];
    return [
      data.branch,
      data.commit,
      data.dirty === true ? "Có thay đổi" : data.dirty === false ? "Sạch" : undefined,
      data.merged === true ? "Đã merge theo Git" : data.merged === false ? "Chưa merge theo Git" : undefined,
      data.ahead !== undefined ? `${data.ahead} chưa push` : undefined,
    ].filter(Boolean).join(" · ");
  };

  return (
    <div class={props.compact ? "task-git-card" : "task-git-details"} onClick={(e) => e.stopPropagation()}>
      <Show when={props.task.merged}>
        <span title="Cờ lưu trên bảng công việc">Đã đánh dấu merge</span>
      </Show>
      <div>
        <button class="btn" type="button" disabled={check()?.loading} onClick={() => void refresh()}>
          {check()?.loading ? "Đang đọc Git…" : result() ? "Làm mới Git" : "Kiểm tra Git"}
        </button>
      </div>
      <div aria-live="polite">
        <Show when={check()?.error}><span role="alert">{check()?.error}</span></Show>
        <Show when={result()}>
          <Show when={!props.compact && !result()?.problem} fallback={<span>{gitSummary()}</span>}>
            <dl>
              <dt>Nhánh và commit</dt>
              <dd><code>{result()?.branch} · {result()?.commit}</code></dd>
              <dt>Thay đổi cục bộ</dt>
              <dd>{result()?.dirty === undefined ? "Chưa xác định" : result()?.dirty ? "Có thay đổi chưa commit" : "Sạch"}</dd>
              <dt>Merge vào {result()?.baseBranch}</dt>
              <dd>{result()?.merged === undefined ? "Chưa xác định" : result()?.merged ? "Đã merge theo Git" : "Chưa merge theo Git"}</dd>
              <dt>Commit chưa push</dt>
              <dd>{result()?.upstream ? `${result()?.ahead ?? "Chưa xác định"} · ${result()?.upstream}` : "Nhánh chưa có upstream"}</dd>
            </dl>
            <small>Số commit dựa trên dữ liệu upstream lưu cục bộ.</small>
          </Show>
        </Show>
      </div>
    </div>
  );
}
