import { defaultColumns, doneColumn } from "../../shared/constants";
import { priorityLabel } from "../lib/vi";
import { boardState, PRIO_COLOR } from "../state/board";

const taskId = "AK-43";
const taskTitle = "Đồng bộ theme sáng tối cho popup";

export function presentationDemoSnapshot() {
  const task = boardState.tasks.find((item) => item.id === taskId && item.title === taskTitle);
  const column = boardState.columns.find((item) => item.id === task?.column) ?? doneColumn(defaultColumns())!;
  return {
    column: column.id === "done" && column.name === "Done" ? "Hoàn thành" : column.name,
    color: column.color,
    id: taskId,
    title: taskTitle,
    priority: task?.priority || "medium",
    assignee: task?.assignee || "codex",
    done: task ? task.checklist.filter((item) => item.done).length : 2,
    total: task?.checklist.length ?? 2,
  };
}

export function PresentationDemo(props: { snapshot: ReturnType<typeof presentationDemoSnapshot> }) {
  const card = props.snapshot;
  return (
    <section class="column presentation-demo-column" style={{ "--col-color": card.color }}
      aria-label={`Cột ${card.column} · Task ${card.id}`}>
      <div class="col-head">
        <span class="swatch" style={{ background: card.color }} aria-hidden="true" />
        <span>{card.column}</span>
        <span class="count">1</span>
      </div>
      <div class="cards">
        <div class="card presentation-demo-card">
          <div class="id">{card.id}</div>
          <div class="title">{card.title}</div>
          <div class="meta">
            <span class="prio">
              <i style={{ background: PRIO_COLOR[card.priority] ?? "var(--p-med)" }} aria-hidden="true" />
              {priorityLabel(card.priority)}
            </span>
          </div>
          <div class="c-foot">
            <div class="c-stats"><span class="c-stat">Checklist {card.done}/{card.total}</span></div>
            <span class="presentation-demo-agent">{card.assignee}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
