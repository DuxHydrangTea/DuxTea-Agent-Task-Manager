import type { z } from "zod";
import { approvedTaskColumn, colByRole, finishedSet } from "../shared/constants";
import type { Board, Column, Task } from "../shared/types";
import { HandoffError } from "../store/handoffs";
import type { ProjectStore } from "../store/store";
import type { FinishInputSchema, HandoffLeasesSchema } from "./schemas";

type Guard = (board: Board, id: string, ...permissions: string[]) => void;
type Finish = z.infer<typeof FinishInputSchema> & z.infer<typeof HandoffLeasesSchema>;

export function openSubs(cols: Column[], tasks: Task[]): Map<string, Task[]> {
  const fin = finishedSet(cols);
  const out = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.parent && !fin.has(task.column)) {
      const children = out.get(task.parent) ?? [];
      children.push(task);
      out.set(task.parent, children);
    }
  }
  return out;
}

export function assertNoOpenSubtasks(store: ProjectStore, board: Board, id: string) {
  const open = openSubs(board.columns, store.tasks()).get(id) ?? [];
  if (!open.length) return;
  const ids = open.map((t) => `${t.id} [${t.column}]`).join(", ");
  throw new Error(`${id} has ${open.length} open sub-task(s): ${ids}. Finish or close them first`);
}

export function startAgentTask(store: ProjectStore, agent: string, board: Board, id: string,
  note: string | undefined, guard: Guard) {
  guard(board, id, "edit", "move");
  const doing = colByRole(board.columns, "in_progress");
  if (!doing) throw new Error("this board has no in-progress column; use move_task");
  return store.startTask(agent, id, doing.id, note?.trim() && board.settings.perms.comment ? note : undefined);
}

export function finishAgentTask(store: ProjectStore, agent: string, board: Board, id: string, args: Finish,
  guard: Guard, normalizeId: (id: string) => string) {
  let task = store.task(id);
  if (!args.summary.trim()) throw new Error("summary is required: what changed and how it was verified");
  const review = colByRole(board.columns, "review");
  let target = review;
  let permissions = ["move", "comment"];
  if (args.done || !review) {
    target = approvedTaskColumn(board.columns, board.settings, task);
    permissions = ["finish", "comment"];
  }
  const requestedMessage = args.commitMessage?.trim();
  if (args.link || requestedMessage) permissions.push("edit");
  assertNoOpenSubtasks(store, board, id);
  try {
    guard(board, id, ...permissions);
  } catch (error) {
    if (!review && !args.done) {
      throw new Error(`${(error as Error).message}; this board has no review column, so finishing means moving to ${target?.name ?? "done"}`);
    }
    throw error;
  }
  if (task.handoff) {
    const lease = args.leases?.find((candidate) => normalizeId(candidate.id) === id);
    if (!args.requestId || !lease || !target) {
      throw new HandoffError("INVALID_INPUT", "Hoàn thành task bàn giao cần mã phiên, request ID và cột đích.");
    }
    const column = target.id;
    const handoff = store.handoffs.finish(agent, { ...lease, id, requestId: args.requestId },
      [column, args.summary, args.link, args.commitMessage],
      () => store.finishHandoffTask(agent, id, column, args.summary, args.link, requestedMessage));
    return { task: store.task(id), handoff };
  }
  const commitMessage = store.completionCommitMessage(task, requestedMessage);
  if (args.link || task.commitMessage !== commitMessage) {
    task = store.updateTask(agent, "mcp", {
      id: task.id,
      ...(args.link ? { link: args.link } : {}),
      ...(task.commitMessage !== commitMessage ? { commitMessage } : {}),
    });
  }
  store.addComment(agent, "mcp", { id: task.id, text: args.summary });
  if (target && task.column !== target.id) task = store.moveTask(agent, "mcp", { id: task.id, column: target.id });
  return { task };
}
