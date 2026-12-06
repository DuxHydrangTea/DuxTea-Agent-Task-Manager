import type { Column, Label, Settings, Task } from "./types";

export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;

export const PERM_NAMES: Record<string, string> = {
  create: "create tasks",
  edit: "edit tasks",
  move: "move tasks between columns",
  finish: "move tasks to the done column",
  close: "close tasks (won't do)",
  comment: "comment",
  delete: "delete tasks",
};

export const ROLE_DONE = "done";
export const ROLE_CLOSED = "closed";
export const ROLE_PENDING_MERGE = "pending_merge";
/** Display label for the pending-merge column (status key stays "pending_merge"). */
export const PENDING_MERGE_LABEL = "Chờ Gộp";
/** Previous display labels of the pending-merge column, used for migrations/lookups. */
export const PENDING_MERGE_LEGACY_LABELS = ["chờ merge", "chờ gộp"];

export const PLAN_STATUSES = [
  "draft",
  "awaiting",
  "approved",
  "implemented",
  "implemented-deviations",
  "superseded",
] as const;

export const PLAN_APPROVED = "approved";
export const PLAN_STORAGE_FILES = "files";
export const TICKET_STORAGE_FILES = "files";

export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ACCENTS: ReadonlyArray<readonly [string, string]> = [
  ["Blue", "#3b82f6"],
  ["Indigo", "#6366f1"],
  ["Violet", "#8b5cf6"],
  ["Pink", "#ec4899"],
  ["Rose", "#f43f5e"],
  ["Orange", "#f97316"],
  ["Amber", "#f59e0b"],
  ["Emerald", "#10b981"],
  ["Teal", "#14b8a6"],
  ["Sky", "#0ea5e9"],
  ["Grey", "#71717a"],
];

export function closedColumn(id = ROLE_CLOSED): Column {
  return { id, name: "Not planned", color: "#7f848e", role: ROLE_CLOSED };
}

export function pendingMergeColumn(id = ROLE_PENDING_MERGE): Column {
  return { id, name: PENDING_MERGE_LABEL, color: "#d4a04a", role: ROLE_PENDING_MERGE };
}

export function defaultColumns(): Column[] {
  return [
    closedColumn(ROLE_CLOSED),
    { id: "todo", name: "Todo", color: "#61afef", role: "" },
    { id: "doing", name: "In Progress", color: "#d19a66", wip: 3, role: "" },
    { id: "review", name: "Review", color: "#e5c07b", role: "" },
    pendingMergeColumn(),
    { id: "done", name: "Done", color: "#98c379", role: ROLE_DONE },
  ];
}

export function defaultLabels(): Omit<Label, "tasks">[] {
  return [
    { name: "bug", color: "#e06c75" },
    { name: "feature", color: "#61afef" },
    { name: "docs", color: "#7f848e" },
    { name: "chore", color: "#56b6c2" },
  ];
}

export function defaultPerms(): Record<string, boolean> {
  return {
    create: true,
    edit: true,
    move: true,
    finish: false,
    close: false,
    comment: true,
    delete: false,
  };
}

/** Returns the done column, falling back to the last ordinary column. */
export function doneColumn(cols: Column[]): Column | undefined {
  const explicit = cols.find((c) => c.role === ROLE_DONE);
  if (explicit) return explicit;
  for (let i = cols.length - 1; i >= 0; i--) {
    if (cols[i].role !== ROLE_CLOSED && cols[i].role !== ROLE_PENDING_MERGE) return cols[i];
  }
  return undefined;
}

export function needsTaskMerge(
  task: Pick<Task, "branch" | "merged">,
  settings: Pick<Settings, "allowMergeToBase" | "baseBranch">,
): boolean {
  const branch = task.branch?.trim();
  return Boolean(settings.allowMergeToBase && !task.merged && branch && branch !== (settings.baseBranch?.trim() || "main"));
}

export function approvedTaskColumn(cols: Column[], settings: Settings, task: Task): Column | undefined {
  const done = doneColumn(cols);
  if (!done) return undefined;
  const pending = cols.find((column) => column.role === ROLE_PENDING_MERGE);
  return needsTaskMerge(task, settings) && pending ? pending : done;
}

export function canMergeTask(cols: Column[], settings: Settings, task: Task): boolean {
  if (!needsTaskMerge(task, settings)) return false;
  return task.column === (cols.find((column) => column.role === ROLE_PENDING_MERGE) ?? doneColumn(cols))?.id;
}

/** Returns the column with the closed role, if the board has one. */
export function closedColumnIn(cols: Column[]): Column | undefined {
  return cols.find((c) => c.role === ROLE_CLOSED);
}

/** Returns the first column available for new work. */
export function startColumn(cols: Column[]): Column | undefined {
  const fin = finishedSet(cols);
  return cols.find((c) => !fin.has(c.id) && c.role !== ROLE_PENDING_MERGE);
}

export function colRole(cols: Column[], i: number): string {
  const col = cols[i];
  if (!col) return "";
  if (col.role) return col.role;
  if (doneColumn(cols)?.id === col.id) return ROLE_DONE;
  const name = `${col.id} ${col.name}`.toLowerCase();
  if (/review|qa|test/.test(name)) return "review";
  if (/progress|doing|wip|active/.test(name)) return "in_progress";
  return startColumn(cols)?.id === col.id ? "todo" : "";
}

export function colByRole(cols: Column[], role: string): Column | undefined {
  const explicit = cols.find((_, i) => colRole(cols, i) === role);
  if (explicit || role !== "in_progress") return explicit;
  const finished = finishedSet(cols);
  const first = cols.findIndex((col) => !finished.has(col.id) && col.role !== ROLE_PENDING_MERGE);
  const next = first >= 0 ? cols[first + 1] : undefined;
  return next && !finished.has(next.id) && next.role !== ROLE_PENDING_MERGE ? next : undefined;
}

/** Returns the set of column ids whose tasks are no longer open (done and closed). */
export function finishedSet(cols: Column[]): Set<string> {
  const set = new Set<string>();
  const done = doneColumn(cols);
  if (done) set.add(done.id);
  const closed = closedColumnIn(cols);
  if (closed) set.add(closed.id);
  return set;
}
