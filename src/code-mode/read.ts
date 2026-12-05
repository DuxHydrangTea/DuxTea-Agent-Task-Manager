import { z } from "zod";
import { normID } from "../mcp/server";
import type { Task } from "../shared/types";
import type { ProjectStore } from "../store/store";
import { CodeModeError, parse } from "./common";

const pageFields = { offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(50).default(20) };
const idSchema = z.string().trim().min(1).max(80);
const textFilter = z.string().trim().min(1).max(120).optional();

function listPage<T, V>(rows: T[], offset: number, limit: number, project: (row: T) => V) {
  const items = rows.slice(offset, offset + limit).map(project);
  return { items, nextOffset: offset + items.length < rows.length ? offset + items.length : null };
}

export function visibleTask(store: ProjectStore, rawId: string) {
  const id = normID(store.meta().settings.prefix, rawId);
  let task: Task | undefined;
  try { task = store.task(id); } catch { /* Missing tasks share the same public error as private tasks. */ }
  if (!task || task.human) throw new CodeModeError("NOT_FOUND", 404, "Task unavailable.");
  return task;
}

const summary = (t: Task) => ({
  id: t.id, title: t.title, column: t.column, priority: t.priority, assignee: t.assignee,
  labels: t.labels, parent: t.parent, updated: t.updated, planStatus: t.planStatus,
});

export const readCapabilities = {
  "board.overview": {
    schema: z.object({}).strict(),
    run(store: ProjectStore) {
      const { project, columns, priorities, settings } = store.meta();
      return { project: { id: project.id, name: project.name }, columns, priorities, prefix: settings.prefix };
    },
  },
  "tasks.list": {
    schema: z.object({ ...pageFields, column: textFilter, assignee: textFilter, priority: textFilter, label: textFilter,
      search: textFilter, sort: z.enum(["updated", "created", "position"]).default("position") }).strict(),
    run(store: ProjectStore, args: unknown, count: (rows: number) => void) {
      const query = parse(this.schema, args);
      const tasks = store.tasks().filter((task) => !task.human &&
        (!query.column || task.column === query.column) && (!query.assignee || task.assignee === query.assignee) &&
        (!query.priority || task.priority === query.priority) && (!query.label || task.labels.includes(query.label)) &&
        (!query.search || `${task.id} ${task.title}`.toLowerCase().includes(query.search.toLowerCase())));
      tasks.sort((a, b) => (query.sort === "updated" ? b.updated - a.updated :
        query.sort === "created" ? b.created - a.created : a.pos - b.pos) || a.id.localeCompare(b.id));
      const result = listPage(tasks, query.offset, query.limit, summary);
      count(result.items.length);
      return result;
    },
  },
  "tasks.get": {
    schema: z.object({ id: idSchema }).strict(),
    run(store: ProjectStore, args: unknown, count: (rows: number) => void) {
      const task = visibleTask(store, parse(this.schema, args).id);
      count(1);
      return { ...summary(task), description: task.description, checklist: task.checklist, due: task.due,
        handoff: task.handoff && { state: task.handoff.state, revision: task.handoff.revision } };
    },
  },
  "plans.get": {
    schema: z.object({ id: idSchema }).strict(),
    run(store: ProjectStore, args: unknown, count: (rows: number) => void) {
      const task = visibleTask(store, parse(this.schema, args).id);
      count(1);
      return { id: task.id, plan: task.plan, status: task.planStatus, version: task.planVersion };
    },
  },
  "activity.list": {
    schema: z.object({ ...pageFields, taskId: idSchema.optional(), afterId: z.number().int().min(0).optional() }).strict(),
    run(store: ProjectStore, args: unknown, count: (rows: number) => void) {
      const query = parse(this.schema, args);
      const visibleIds = new Set(store.tasks().filter((t) => !t.human).map((t) => t.id));
      const id = query.taskId ? visibleTask(store, query.taskId).id : undefined;
      const events = store.events(1000).filter((event) => (!event.taskId || visibleIds.has(event.taskId)) &&
        (!id || event.taskId === id) && (event.id > (query.afterId ?? 0)));
      const result = listPage(events, query.offset, query.limit, ({ id, t, who, via, action, taskId }) =>
        ({ id, t, who, via, action, taskId }));
      count(result.items.length);
      return result;
    },
  },
};

export type ReadCapability = keyof typeof readCapabilities;
