import { createSignal } from "solid-js";
import type { BasePushPreview } from "../../shared/types";
import { boardState, online, projId, showToast } from "../state/board";
import { openConfirm } from "./DialogModal";

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || "Không nhận được phản hồi từ Git.");
  return body;
}

export function SyncBaseButton() {
  const [busy, setBusy] = createSignal(false);
  const branch = () => boardState.settings.baseBranch?.trim() || "main";
  const enabled = () => Boolean(boardState.project.dir && projId() === boardState.project.id && online() !== false);

  async function sync(button: HTMLButtonElement) {
    if (busy() || !enabled()) return;
    const project = projId();
    const url = `/api/p/${encodeURIComponent(project)}/git/push`;
    setBusy(true);
    try {
      const preview = await readResponse<BasePushPreview>(await fetch(url));
      if (project !== projId()) return;
      const target = `${preview.remote}/${preview.targetBranch}`;
      if (!preview.count) {
        showToast(`${target} đã cập nhật.`);
        return;
      }
      const remaining = preview.count - preview.commits.length;
      const message = [
        `${preview.count} commit sẽ được push từ ${preview.branch} lên ${target}.`,
        "",
        ...preview.commits,
        ...(remaining > 0 ? [`… và ${remaining} commit khác`] : []),
      ].join("\n");
      const confirmed = await openConfirm({ title: `Sync ${preview.branch}`, message, confirmText: "Push lên Git" });
      if (!confirmed || project !== projId()) return;
      const result = await readResponse<{ remote: string; targetBranch: string; count: number }>(await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: preview.token }),
      }));
      showToast(`Đã push ${result.count} commit lên ${result.remote}/${result.targetBranch}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể push nhánh gốc.");
    } finally {
      setBusy(false);
      if (button.isConnected && project === projId()) button.focus();
    }
  }

  return (
    <button type="button" class="ctl" disabled={!enabled() || busy()} aria-busy={busy()}
      title={boardState.project.dir ? "Xem trước và push nhánh gốc" : "Dự án chưa có thư mục Git"}
      onClick={(e) => void sync(e.currentTarget)}>
      {busy() ? "Đang sync…" : `Sync ${branch()}`}
    </button>
  );
}
