import { For, Show } from "solid-js";
import { defaultColumns } from "../../shared/constants";
import { boardState } from "../state/board";

const taskId = "AK-43";
const taskTitle = "Đồng bộ theme sáng tối cho popup";
export const demoSteps = [
  { id: "todo", status: "Cần làm", detail: "Trong giao diện sáng, hộp thoại thêm việc vẫn có nền tối." },
  { id: "doing", status: "Đang làm", detail: "Agent tái hiện lỗi và sửa nguồn màu của hộp thoại." },
  { id: "review", status: "Chờ duyệt", detail: "Mở lại cùng hộp thoại. Nền và chữ đã khớp với giao diện sáng." },
  { id: "pending_merge", status: "Chờ merge", detail: "Kết quả đã được duyệt. Nhánh sửa lỗi đang chờ gộp." },
  { id: "done", status: "Hoàn thành", detail: "Bản sửa đã được gộp. Kết quả vẫn xem được ngay trên task." },
] as const;

export function presentationDemoSnapshot() {
  const task = boardState.tasks.find((item) => item.id === taskId && item.title === taskTitle);
  const defaults = defaultColumns();
  return {
    colors: demoSteps.map(({ id }) => boardState.columns.find((column) => column.id === id)?.color ??
      defaults.find((column) => column.id === id)!.color),
    checks: task?.checklist.length ?? 2,
  };
}

export function PresentationDemo(props: { snapshot: ReturnType<typeof presentationDemoSnapshot>; step: number }) {
  const status = () => demoSteps[props.step];
  const version = () => props.step < 2 ? "before" : "after";
  return (
    <>
      <section class="presentation-journey" aria-label="Mô phỏng hành trình AK-43"
        style={{ "--demo-lane": props.step }}>
        <div class="presentation-journey-columns">
          <For each={demoSteps}>
            {(lane, index) => (
              <div class="presentation-journey-lane" style={{ "--lane-color": props.snapshot.colors[index()] }}
                aria-current={index() === props.step ? "step" : undefined}>
                {lane.status}
              </div>
            )}
          </For>
        </div>
        <div class="presentation-journey-track">
          <div class="presentation-journey-token">
            <div class="card presentation-demo-card" aria-label={`${taskId} · ${status().status}`}>
              <div class="id">{taskId}</div>
              <div class="title">{taskTitle}</div>
              <Show when={props.step >= 2 && props.snapshot.checks > 0}>
                <div class="presentation-demo-checks">Checklist {props.snapshot.checks}/{props.snapshot.checks}</div>
              </Show>
            </div>
          </div>
        </div>
      </section>
      <Show when={version()} keyed>
        {(sample) => (
          <figure class="presentation-popup-figure" data-version={sample}>
            <figcaption>
              <strong>{sample === "before" ? "Trước khi sửa" : "Sau khi sửa"}</strong>
              <span>Theme sáng</span>
            </figcaption>
            <div class="presentation-popup-preview" aria-hidden="true">
              <div class="presentation-popup-sample">
                <b>Thêm công việc mới</b>
                <span class="presentation-popup-input">Nhập tiêu đề công việc…</span>
                <div class="presentation-popup-actions"><span>Hủy</span><span>Tạo công việc</span></div>
              </div>
            </div>
          </figure>
        )}
      </Show>
    </>
  );
}
