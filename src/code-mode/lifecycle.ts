import { z } from "zod";
import { finishAgentTask, startAgentTask } from "../mcp/lifecycle";
import { normID } from "../mcp/server";
import { HandoffLeasesSchema, PrepareHandoffSchema, ResumeTaskSchema } from "../mcp/schemas";
import type { Board } from "../shared/types";
import type { TaskManagerDB } from "../store/db";
import { HandoffError } from "../store/handoffs";
import { CodeModeError, digest, parse } from "./common";
import { visibleTask } from "./read";
import type { Credential } from "./service";

const ids = { id: z.string().trim().min(1).max(80), requestId: z.string().uuid() };
export const lifecycleSchema = z.discriminatedUnion("action", [
  z.object({ ...ids, action: z.literal("start"), note: z.string().max(4000).optional() }).strict(),
  PrepareHandoffSchema.extend({ ...ids, action: z.literal("prepareHandoff"), note: z.string().trim().min(1).max(4000),
    target: z.string().max(80).optional() }).strict(),
  ResumeTaskSchema.extend({ ...ids, action: z.literal("resume") }).strict(),
  z.object({ ...ids, ...HandoffLeasesSchema.shape, action: z.literal("finish"), done: z.boolean().optional(),
    summary: z.string().trim().min(1).max(4000), link: z.string().max(2048).optional(),
    commitMessage: z.string().max(500).optional() }).strict(),
]);

type Reply = { action: string; taskId: string; [key: string]: unknown };

function lifecycleError(error: unknown) {
  if (error instanceof CodeModeError) return error;
  if (error instanceof HandoffError) {
    const { code } = error;
    if (code === "INVALID_INPUT") return new CodeModeError("INVALID_REQUEST", 400, error.message);
    if (code === "FORBIDDEN") return new CodeModeError("FORBIDDEN", 403, error.message);
    return new CodeModeError(code, 409, error.message);
  }
  return new CodeModeError("CONFLICT", 409, (error as Error).message || "Lifecycle command failed.");
}

export class Lifecycle {
  constructor(private readonly kdb: TaskManagerDB) {
    kdb.db.exec(`CREATE TABLE IF NOT EXISTS code_mode_lifecycle (
      pid TEXT NOT NULL, agent TEXT NOT NULL, request_id TEXT NOT NULL, action TEXT NOT NULL, task_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, state TEXT NOT NULL, result TEXT, created INTEGER NOT NULL,
      PRIMARY KEY (pid,agent,request_id))`);
  }

  run({ pid, agent }: Credential, raw: unknown): Reply {
    const input = parse(lifecycleSchema, raw);
    const store = this.kdb.project(pid);
    const task = visibleTask(store, input.id);
    const id = task.id;
    const board = store.meta();
    const normalize = (raw: string) => normID(board.settings.prefix, raw);
    const guard = (current: Board, _id: string, ...permissions: string[]) => {
      if (permissions.some((permission) => !current.settings.perms[permission])) {
        throw new CodeModeError("FORBIDDEN", 403, "Board permission unavailable.");
      }
    };
    const fingerprint = digest(JSON.stringify({ ...input, id }));
    const params = [pid, agent, input.requestId] as const;
    const prior = this.kdb.db.query<{ fingerprint: string; state: string; result: string | null }, [string, string, string]>(
      "SELECT fingerprint,state,result FROM code_mode_lifecycle WHERE pid=? AND agent=? AND request_id=?").get(...params);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new CodeModeError("CONFLICT", 409, "Request ID is already in use.");
      if (prior.state === "applied" && prior.result) {
        const result = JSON.parse(prior.result) as Reply & { revision?: number; handoff?: { revision: number } };
        const revision = result.revision ?? result.handoff?.revision;
        if (revision !== undefined && store.handoffs.get(id).revision !== revision) {
          throw new CodeModeError("CONFLICT", 409, "The handoff session has changed since this request.");
        }
        if (input.action === "resume") guard(board, id, "edit");
        return result;
      }
      if (prior.state === "failed" && prior.result) {
        const fail = JSON.parse(prior.result);
        throw new CodeModeError(fail.code, fail.status, fail.message);
      }
      throw new CodeModeError("CONFLICT", 409, "The previous lifecycle command was interrupted. Inspect the task before retrying.");
    }
    this.kdb.db.query(`INSERT INTO code_mode_lifecycle(pid,agent,request_id,action,task_id,fingerprint,state,created)
      VALUES(?,?,?,?,?,?,'running',?)`).run(...params, input.action, id, fingerprint, Date.now());
    const save = (state: string, result: unknown) => this.kdb.db.query(
      "UPDATE code_mode_lifecycle SET state=?,result=? WHERE pid=? AND agent=? AND request_id=?")
      .run(state, JSON.stringify(result), ...params);
    try {
      const { action } = input;
      let output: Reply;
      switch (action) {
        case "start": {
          const started = startAgentTask(store, agent, board, id, input.note, guard);
          output = { action, taskId: id, column: started.task.column, assignee: started.task.assignee,
            branch: started.task.branch, worktree: started.task.worktree, worktreeInfo: started.worktreeInfo };
          break;
        }
        case "prepareHandoff":
          output = { action, ...store.handoffs.prepare(agent, "mcp", { ...input, id }) };
          break;
        case "resume":
          output = { action, ...store.handoffs.resume(agent, { ...input, id }) };
          break;
        case "finish": {
          const leases = new Map((input.leases ?? []).map((lease) => [normalize(lease.id), lease]));
          output = store.withHandoffLeases(leases, () => {
            const { task, handoff } = finishAgentTask(store, agent, board, id, input, guard, normalize);
            const result = { action, taskId: id, column: task.column, commitMessage: task.commitMessage, handoff };
            save("applied", result);
            return result;
          });
          return output;
        }
      }
      save("applied", output);
      return output;
    } catch (error) {
      const failure = lifecycleError(error);
      const persisted = this.kdb.db.query<{ state: string; result: string | null }, [string, string, string]>(
        "SELECT state,result FROM code_mode_lifecycle WHERE pid=? AND agent=? AND request_id=?").get(...params);
      if (persisted?.state === "applied" && persisted.result) return JSON.parse(persisted.result);
      if (failure.code === "RETRYABLE") {
        this.kdb.db.query("DELETE FROM code_mode_lifecycle WHERE pid=? AND agent=? AND request_id=?").run(...params);
      } else {
        save("failed", { code: failure.code, status: failure.status, message: failure.message });
      }
      throw failure;
    }
  }
}
