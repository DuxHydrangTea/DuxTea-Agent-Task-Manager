import { z } from "zod";
import { colRole, finishedSet, startColumn } from "../shared/constants";
import type { Task } from "../shared/types";
import type { TaskManagerDB } from "../store/db";
import type { ProjectStore } from "../store/store";
import { CodeModeError, digest, parse, randomUUID } from "./common";
import { encode } from "./protocol";
import { visibleTask } from "./read";
import type { Credential } from "./service";

const title = z.string().trim().min(1).max(200);
const description = z.string().max(5000);
const key = z.string().trim().min(1).max(80);
const priority = z.enum(["low", "medium", "high", "urgent"]);
const checkText = z.string().trim().min(1).max(300);
export const draftSchemas = {
  "draft.createTask": z.object({ title, description: description.optional(), column: key.optional(),
    priority: priority.optional(), labels: z.array(key).max(12).optional(),
    checklist: z.array(checkText).max(24).optional() }).strict(),
  "draft.patchTask": z.object({ id: key, title: title.optional(), description: description.optional(),
    priority: priority.optional(), assignee: z.string().trim().max(80).optional(),
    labels: z.array(key).max(12).optional() }).strict(),
  "draft.updateChecklist": z.object({ id: key,
    checklist: z.array(z.object({ text: checkText, done: z.boolean() }).strict()).max(24) }).strict(),
  "draft.addComment": z.object({ id: key, text: z.string().trim().min(1).max(4000) }).strict(),
  "draft.moveTask": z.object({ id: key, column: key }).strict(),
};
type Name = keyof typeof draftSchemas;
type Operation = { [K in Name]: { name: K; input: z.infer<(typeof draftSchemas)[K]>; before: unknown; fingerprint: string } }[Name];

const perms: Record<Name, string> = {
  "draft.createTask": "create", "draft.patchTask": "edit", "draft.updateChecklist": "edit",
  "draft.addComment": "comment", "draft.moveTask": "move",
};
const invalid = (message: string) => new CodeModeError("INVALID_REQUEST", 400, message);
const expired = (state: string, expires: number) => state === "pending" && expires <= Date.now() ? "expired" : state;

function prepare(store: ProjectStore, name: Name, raw: unknown): Operation {
  const input = parse(draftSchemas[name] as z.ZodType<Operation["input"]>, raw);
  const meta = store.meta();
  if (!meta.settings.perms[perms[name]]) throw new CodeModeError("FORBIDDEN", 403, "Board permission unavailable.");
  let task: Task | undefined;
  if ("id" in input) {
    task = visibleTask(store, input.id);
    input.id = task.id;
    const handoff = task.handoff?.state;
    if (handoff && handoff !== "legacy" && !(name === "draft.addComment" && handoff === "inactive")) {
      throw new CodeModeError("CONFLICT", 409, "This task requires a lifecycle command or a handoff session.");
    }
  }
  if ("labels" in input && input.labels?.some((name) => !meta.labels.some((label) => label.name === name))) {
    throw invalid("Unknown label.");
  }
  if ("assignee" in input && input.assignee && !meta.members.some((m) => m.name === input.assignee)) {
    throw invalid("Unknown assignee.");
  }
  if (name === "draft.moveTask" || name === "draft.createTask") {
    const pos = input as { column?: string };
    pos.column ||= startColumn(meta.columns)?.id;
    const index = meta.columns.findIndex((col) => col.id === pos.column);
    const role = index < 0 ? "" : colRole(meta.columns, index);
    if (!role || !["backlog", "todo"].includes(role)) throw invalid("Choose a backlog or todo column.");
    if (task && (task.branch || task.worktree ||
      !["backlog", "todo"].includes(colRole(meta.columns, meta.columns.findIndex((col) => col.id === task!.column))))) {
      throw invalid("This move requires the existing task workflow.");
    }
  }
  if (name === "draft.patchTask" && Object.keys(input).length === 1) throw invalid("Specify a field to update.");
  const finished = finishedSet(meta.columns);
  const children = name === "draft.moveTask" && store.tasks()
    .filter((child) => child.parent === task?.id && !finished.has(child.column)).map(({ id, column, updated }) => ({ id, column, updated }));
  if (children && children.length) throw new CodeModeError("CONFLICT", 409, "Task has open subtasks.");
  const before = task && Object.fromEntries(Object.keys(input).filter((k) => k !== "id" && k !== "text")
    .map((key) => [key, task![key as keyof Task] ?? null]));
  const fingerprint = digest(JSON.stringify([task, meta.columns, meta.members, meta.labels.map((l) => l.name),
    meta.settings.defaultCol, meta.settings.perms, children]));
  return { name, input, before: before ?? null, fingerprint } as Operation;
}

type ProposalRow = {
  id: string; pid: string; agent: string; credential: string; run: string; state: string;
  operations: string; expires: number; decision: string | null; request_id: string | null;
  operator: string | null; tasks: string | null; summary: string;
};

export class Drafts {
  constructor(private readonly kdb: TaskManagerDB) {
    kdb.db.exec(`CREATE TABLE IF NOT EXISTS code_mode_proposals (
      id TEXT PRIMARY KEY, pid TEXT NOT NULL, agent TEXT NOT NULL, credential TEXT NOT NULL, run TEXT NOT NULL,
      state TEXT NOT NULL, operations TEXT NOT NULL, expires INTEGER NOT NULL, decision TEXT,
      request_id TEXT, operator TEXT, tasks TEXT, summary TEXT NOT NULL,
      UNIQUE(pid,request_id))`);
  }

  collect(store: ProjectStore, operations: Operation[], name: Name, args: unknown) {
    if (operations.length >= 20) throw new CodeModeError("LIMIT_EXCEEDED", 413, "Too many proposed changes.");
    const operation = prepare(store, name, args);
    encode([...operations, operation], 96 * 1024);
    operations.push(operation);
    return { proposed: operations.length };
  }

  save(credential: Credential, run: string, operations: Operation[], summary: string) {
    if (!operations.length) return undefined;
    const id = randomUUID();
    this.kdb.db.query(`INSERT INTO code_mode_proposals(id,pid,agent,credential,run,state,operations,expires,summary)
      VALUES(?,?,?,?,?,'pending',?,?,?)`)
      .run(id, credential.pid, credential.agent, credential.id, run, JSON.stringify(operations), Date.now() + 600000, summary);
    return id;
  }

  private view(row: ProposalRow) {
    const operations = JSON.parse(row.operations) as Operation[];
    return { id: row.id, agent: row.agent, runId: row.run, version: 1, status: expired(row.state, row.expires),
      expires: row.expires, summary: JSON.parse(row.summary),
      operations: operations.map(({ name, input, before }) => ({ name, input, before })),
      operator: row.operator, taskIds: row.tasks ? JSON.parse(row.tasks) as string[] : undefined };
  }

  list(pid: string) {
    return this.kdb.db.query<ProposalRow, [string, number]>(`SELECT * FROM code_mode_proposals WHERE pid=?
      ORDER BY (state='pending' AND expires>?) DESC, rowid DESC LIMIT 25`)
      .all(pid, Date.now()).map((row) => this.view(row));
  }

  decide(pid: string, id: string, operator: string, input: { requestId: string; version: number; decision: "approve" | "reject" },
    authorize: (credential: string) => unknown) {
    const query = this.kdb.db.query<ProposalRow, [string, string]>("SELECT * FROM code_mode_proposals WHERE id=? AND pid=?");
    const result = () => {
      const row = query.get(id, pid);
      if (!row) throw new CodeModeError("NOT_FOUND", 404, "Proposal unavailable.");
      return row;
    };
    let warning: string | undefined;
    try {
      this.kdb.atomic(() => {
        const row = result();
        if (input.version !== 1) throw new CodeModeError("STALE_PROPOSAL", 409, "Proposal version changed.");
        if (row.request_id === input.requestId && row.operator === operator && row.decision === input.decision) return;
        if (expired(row.state, row.expires) !== "pending") throw new CodeModeError("CONFLICT", 409, "Proposal is no longer pending.");
        const duplicate = this.kdb.db.query("SELECT id FROM code_mode_proposals WHERE pid=? AND request_id=?").get(pid, input.requestId);
        if (duplicate) throw new CodeModeError("CONFLICT", 409, "Decision request ID is already in use.");
        const taskIds = new Set<string>();
        let state = "rejected";
        if (input.decision === "approve") {
          authorize(row.credential);
          const store = this.kdb.project(pid);
          const operations = JSON.parse(row.operations) as Operation[];
          const stale = operations.some((op) => {
            try { return prepare(store, op.name, op.input).fingerprint !== op.fingerprint; }
            catch { return true; }
          });
          if (stale) {
            this.kdb.db.query("UPDATE code_mode_proposals SET state='stale' WHERE id=?").run(id);
            return;
          }
          for (const op of operations) {
            switch (op.name) {
              case "draft.createTask": taskIds.add(store.createTask(row.agent, "mcp", op.input).id); break;
              case "draft.patchTask":
              case "draft.updateChecklist": taskIds.add(store.updateTask(row.agent, "mcp", op.input).id); break;
              case "draft.addComment": store.addComment(row.agent, "mcp", op.input); taskIds.add(op.input.id); break;
              case "draft.moveTask": taskIds.add(store.moveTask(row.agent, "mcp", op.input).id); break;
            }
          }
          for (const taskId of taskIds) this.kdb.write(() => ({
            pid, event: { id: 0, t: 0, who: operator, via: "ui", action: "code_mode_applied", taskId, detail: row.agent },
          }));
          state = "applied";
        }
        this.kdb.db.query("UPDATE code_mode_proposals SET state=?,decision=?,request_id=?,operator=?,tasks=? WHERE id=?")
          .run(state, input.decision, input.requestId, operator, JSON.stringify([...taskIds]), id);
      }, () => { warning = "Board updated. Retry syncing the project files."; });
    } catch (error) {
      if (error instanceof CodeModeError) throw error;
      const row = result();
      if (row.state === "applied" && row.request_id === input.requestId) {
        return { ...this.view(row), warning: "Board updated. Retry syncing the project files." };
      }
      throw new CodeModeError("CONFLICT", 409, "The board rejected a change. No proposal changes were applied.");
    }
    const row = result();
    if (row.state === "stale") throw new CodeModeError("STALE_PROPOSAL", 409, "Board changed since this proposal was created.");
    return { ...this.view(row), ...(warning ? { warning } : {}) };
  }
}

export type DraftOperation = Operation;
