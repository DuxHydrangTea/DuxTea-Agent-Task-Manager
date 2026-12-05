import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  NAME_RE,
  PERM_NAMES,
  PLAN_STORAGE_FILES,
  PRIORITIES,
  ROLE_CLOSED,
  ROLE_DONE,
  ROLE_PENDING_MERGE,
  TICKET_STORAGE_FILES,
  approvedTaskColumn,
  colByRole,
  colRole,
  finishedSet,
  startColumn,
} from "../shared/constants";
import type { Board, Check, Column, Label, Task } from "../shared/types";
import type { KanbanDB } from "../store/db";
import { archived, type ProjectStore } from "../store/store";
import { HandoffError } from "../store/handoffs";
import { validateDiagrams } from "./diagrams";
import { listPlansText, planComments, planText } from "./plans";
import {
  AgentTaskInputSchema,
  AgentTaskPatchSchema,
  CheckInputSchema,
  CloseInputSchema,
  CommentToolInputSchema,
  CreateManySchema,
  DiagramInputSchema,
  FinishInputSchema,
  HandoffLeasesSchema,
  IDInputSchema,
  ListInputSchema,
  MoveInputSchema,
  PlanInputSchema,
  PlansInputSchema,
  PrepareHandoffSchema,
  ProgressInputSchema,
  StartInputSchema,
  ResumeTaskSchema,
} from "./schemas";

// ---------- forgiving input resolution ----------

export { colByRole, colRole } from "../shared/constants";

export function resolveColumn(cols: Column[], input: string): string {
  const trimmed = input.trim();
  const valid: string[] = [];
  for (const c of cols) {
    if (c.id === trimmed) return c.id;
    valid.push(`${c.id} (${c.name})`);
  }
  const low = trimmed.toLowerCase();
  for (const c of cols) {
    if (c.id.toLowerCase() === low || c.name.toLowerCase() === low) {
      return c.id;
    }
  }
  throw new Error(`unknown column ${JSON.stringify(trimmed)}; valid: ${valid.join(", ")}`);
}

export function resolveLabels(labels: Label[], input: string[]): string[] {
  return input.map((raw) => {
    const cleaned = raw.trim().replace(/^#/, "");
    const low = cleaned.toLowerCase();
    const match = labels.find((l) => l.name.toLowerCase() === low);
    return match ? match.name : cleaned;
  });
}

export function normID(prefix: string, raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return `${prefix}-${trimmed}`;
  }
  return trimmed.toUpperCase();
}

export function findItem(cl: Check[], rawItem: string): number {
  const item = rawItem.trim();
  if (!item) {
    throw new Error("item is required: a 0-based index or (part of) the item's text");
  }
  if (/^-?\d+$/.test(item)) {
    const idx = Number.parseInt(item, 10);
    if (idx < 0 || idx >= cl.length) {
      throw new Error(`item ${idx} out of range; checklist has ${cl.length} items`);
    }
    return idx;
  }
  const low = item.toLowerCase();
  let match = -1;
  for (let i = 0; i < cl.length; i++) {
    const textLow = cl[i].text.toLowerCase();
    if (textLow === low) return i;
    if (textLow.includes(low)) {
      if (match >= 0) {
        throw new Error(
          `item ${JSON.stringify(item)} matches more than one checklist entry; use its index`
        );
      }
      match = i;
    }
  }
  if (match < 0) {
    const listed = cl.map((c, i) => `${i}: ${c.text}`).join("; ");
    throw new Error(`no checklist item matches ${JSON.stringify(item)}; items: ${listed}`);
  }
  return match;
}

export function openSubs(cols: Column[], tasks: Task[]): Map<string, Task[]> {
  const fin = finishedSet(cols);
  const out = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.parent && !fin.has(t.column)) {
      const arr = out.get(t.parent) ?? [];
      arr.push(t);
      out.set(t.parent, arr);
    }
  }
  return out;
}

export function subProgress(cols: Column[], tasks: Task[]): Record<string, string> {
  const fin = finishedSet(cols);
  const done: Record<string, number> = {};
  const total: Record<string, number> = {};
  for (const t of tasks) {
    if (t.parent) {
      total[t.parent] = (total[t.parent] ?? 0) + 1;
      if (fin.has(t.column)) {
        done[t.parent] = (done[t.parent] ?? 0) + 1;
      }
    }
  }
  const out: Record<string, string> = {};
  for (const p of Object.keys(total)) {
    out[p] = `${done[p] ?? 0}/${total[p]}`;
  }
  return out;
}

export function checkDone(cl: Check[]): string {
  if (cl.length === 0) return "";
  const done = cl.filter((c) => c.done).length;
  return `${done}/${cl.length}`;
}

export function pickNext(
  cols: Column[],
  tasks: Task[],
  agent: string
): { best?: Task; reason: string; alts: Task[] } {
  if (cols.length === 0) {
    return { reason: "board has no columns", alts: [] };
  }
  const todo = colByRole(cols, "todo");
  const doing = colByRole(cols, "in_progress");
  const fin = finishedSet(cols);
  const blocked = openSubs(cols, tasks);
  const ready = tasks.find((t) => !t.human && t.handoff?.state === "ready" && t.assignee === agent);
  if (ready) return { best: ready, reason: "handoff ready for you; use resume_task", alts: [] };

  for (const t of tasks) {
    if (t.handoff?.state === "pending") continue;
    if ((blocked.get(t.id)?.length ?? 0) > 0) continue;
    if (
      !t.human &&
      t.assignee === agent &&
      !fin.has(t.column) &&
      t.column !== todo?.id &&
      (!doing || t.column === doing.id)
    ) {
      return {
        best: t,
        reason: "you already have this in progress; finish it before starting something new",
        alts: [],
      };
    }
  }

  const cand = tasks.filter(
    (t) =>
      !t.human &&
      t.column === todo?.id &&
      (!t.assignee || t.assignee === agent) &&
      (blocked.get(t.id)?.length ?? 0) === 0
  );

  if (cand.length === 0) {
    return {
      reason: `nothing to pick up: no unassigned, non-human tasks in ${todo?.name ?? "todo"}`,
      alts: [],
    };
  }

  const prioRank = (p: string) => {
    const idx = (PRIORITIES as readonly string[]).indexOf(p);
    return idx >= 0 ? idx : PRIORITIES.length;
  };

  cand.sort((a, b) => {
    const pr = prioRank(a.priority) - prioRank(b.priority);
    if (pr !== 0) return pr;
    const da = a.due || "~";
    const db = b.due || "~";
    if (da !== db) return da < db ? -1 : 1;
    return a.pos - b.pos;
  });

  let reason = `highest priority (${cand[0].priority}) open task in ${todo?.name ?? "todo"}`;
  if (cand[0].due) {
    reason += `, due ${cand[0].due}`;
  }
  if (doing && doing.wip && doing.wip > 0) {
    const inDoing = tasks.filter((t) => t.column === doing.id).length;
    if (inDoing >= doing.wip) {
      reason += `; note: ${doing.name} is at its WIP limit (${inDoing}/${doing.wip}), consider finishing something first`;
    }
  }

  return {
    best: cand[0],
    reason,
    alts: cand.slice(1, 4),
  };
}

// ---------- server factory ----------

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function errorResult(err: unknown) {
  if (err instanceof HandoffError) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: `${err.code}: ${err.message}` }],
      structuredContent: { code: err.code, message: err.message, current: err.current },
    };
  }
  return {
    isError: true,
    content: [{ type: "text" as const, text: (err as Error).message || String(err) }],
  };
}

export function createMcpServer(
  s: ProjectStore,
  agent: string,
  version: string,
  baseURL: string
): McpServer {
  const link = `${baseURL}/#${s.projectID()}/`;
  const urlNote = `task url = ${link}<id>`;

  const srv = new McpServer(
    { name: "agent-kanban", version },
    {
      instructions:
        `Kanban board for project ${s.projectID()}, shared live with the humans on this project. ` +
        "Use it proactively for any non-trivial coding work:\n" +
        "1. next_task (or my_tasks) to see what to work on; create_task / create_tasks when the user asks for work that has no task yet.\n" +
        "2. start_task when you begin: it assigns you, moves the task to in progress and posts your plan.\n" +
        "3. update_progress as you go: tick checklist items, post short notes about decisions and blockers.\n" +
        "4. finish_task when done: summary of what changed and how it was verified, plus the PR link; it goes to review.\n" +
        "A task that should not be done at all (duplicate, obsolete, won't fix) is closed with close_task and a reason, not finished.\n" +
        "Tasks can have sub-tasks one level deep (parent on create_task/update_task). Work on the sub-tasks; a parent can't be finished while any is open.\n" +
        "For non-trivial work, attach an implementation plan with set_plan before coding; a human approves it on the board, so build only once get_plan says approved.\n" +
        "Every result includes the task url; share it with the user. Columns and labels accept names in any case; ids accept 12 or KB-12. " +
        "When a task has a worktree path, perform all file edits and test runs inside that worktree directory instead of the main repository root. " +
        "For a task marked handoff ready, generate a random 32-byte base64url token and call resume_task with the current revision and a request UUID. Include its lease on task writes and use a new requestId for finish_task. Stop filesystem work before prepare_handoff and keep the token private. " +
        "Tasks marked human-only are not yours: they are hidden from list_tasks and read-only. If a call returns permission denied, don't retry; tell the user.",
    }
  );

  const line = (t: Task, comments = 0) => {
    let st = `${t.id} [${t.column}] ${t.priority} ${JSON.stringify(t.title)}`;
    if (t.parent) st += ` ↳${t.parent}`;
    if (t.assignee) st += ` @${t.assignee}`;
    if (t.due) st += ` due ${t.due}`;
    if (t.labels.length > 0) st += ` #${t.labels.join(" #")}`;
    const c = checkDone(t.checklist);
    if (c) st += ` [${c}]`;
    if (comments > 0) st += ` (${comments} comments)`;
    if (t.planStatus) st += ` {plan v${t.planVersion ?? 0} ${t.planStatus}}`;
    return st;
  };

  const taskStatus = (verb: string, t: Task, b: Board) => {
    const col = b.columns.find((c) => c.id === t.column)?.name ?? t.column;
    let st = `${verb} ${t.id} ${JSON.stringify(t.title)} → ${col}`;
    if (t.assignee) st += ` · assigned ${t.assignee}`;
    const c = checkDone(t.checklist);
    if (c) st += ` · checklist ${c}`;
    return `${st} · ${link}${t.id}`;
  };

  const meta = () => s.meta();
  const idOf = (b: Board, raw: string) => normID(b.settings.prefix, raw);
  const withLeases = <T>(args: z.infer<typeof HandoffLeasesSchema>, fn: () => T): T => {
    const b = meta();
    const leases = new Map((args.leases ?? []).map((lease) => [idOf(b, lease.id), lease]));
    return s.withHandoffLeases(leases, fn);
  };

  const guard = (b: Board, taskId: string, ...perms: string[]) => {
    if (!b.members.some((m) => m.name === agent)) {
      s.joinAgent(agent);
    }
    if (taskId) {
      try {
        const t = s.task(taskId);
        if (t.human) {
          throw new Error(
            `${taskId} is a human-only task; agents skip it. Pick another task (next_task) or ask the user`
          );
        }
      } catch (err) {
        if ((err as Error).message.includes("human-only")) throw err;
      }
    }
    for (const perm of perms) {
      if (!b.settings.perms[perm]) {
        s.logBlocked(agent, perm, taskId);
        throw new Error(
          `permission denied: agents may not ${PERM_NAMES[perm] ?? perm} on this board (a human can change this in Settings → MCP & skill)`
        );
      }
    }
  };

  const noOpenSubs = (taskId: string) => {
    const b = meta();
    const tasks = s.tasks();
    const open = openSubs(b.columns, tasks).get(taskId) ?? [];
    if (open.length === 0) return;
    const ids = open.map((t) => `${t.id} [${t.column}]`).join(", ");
    throw new Error(`${taskId} has ${open.length} open sub-task(s): ${ids}. Finish or close them first`);
  };

  const ro = { readOnlyHint: true };

  // ---- read tools ----

  srv.registerTool(
    "get_board",
    {
      description:
        "Board metadata: columns in order (task counts, WIP limits, workflow role), labels, members, priorities and your permissions. Call this once at the start of a session.",
      annotations: ro,
    },
    () => {
      try {
        const b = meta();
        guard(b, "");
        const tasks = s.tasks();
        const fin = finishedSet(b.columns);
        let open = 0;
        const counts: Record<string, number> = {};
        for (const t of tasks) {
          counts[t.column] = (counts[t.column] ?? 0) + 1;
          if (t.assignee === agent && !fin.has(t.column)) open++;
        }
        const lines: string[] = [
          `project ${s.projectID()} (${b.settings.board}); you are ${agent}, ${open} open task(s) assigned to you; ${urlNote}`,
          "columns:",
        ];
        b.columns.forEach((c, idx) => {
          let row = `- ${c.id} ${JSON.stringify(c.name)} role=${colRole(b.columns, idx)} tasks=${counts[c.id] ?? 0}`;
          if (c.wip && c.wip > 0) row += ` wip=${c.wip}`;
          lines.push(row);
        });
        lines.push(`labels: ${b.labels.map((l) => `${l.name}(${l.tasks})`).join(" ")}`);
        lines.push(
          `members: ${b.members.map((m) => (m.agent ? `${m.name}(agent)` : m.name)).join(" ")}`
        );
        if (b.settings.planStorage === PLAN_STORAGE_FILES) {
          lines.push(
            "plans: repo files in .agent-kanban/plans/ (edit the .mdx with your own tools; set_plan path= once to link a new one; status only via set_plan)"
          );
        } else {
          lines.push("plans: on the board (set_plan path= or body=)");
        }
        if (b.settings.ticketStorage === TICKET_STORAGE_FILES) {
          lines.push(
            "tickets: also exported to .agent-kanban/tasks/<id>.yml for open tickets (read them for context; read-only: change tickets through these tools, file edits are overwritten)"
          );
        }
        lines.push(`priorities: ${b.priorities.join(">")}`);
        const permList = Object.keys(PERM_NAMES)
          .sort()
          .map((k) => `${b.settings.perms[k] ? "+" : "-"}${k}`)
          .join(" ");
        lines.push(`permissions: ${permList}`);
        return textResult(lines.join("\n"));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "list_labels",
    {
      description: "All labels with task counts.",
      annotations: ro,
    },
    () => {
      try {
        const b = meta();
        return textResult(b.labels.map((l) => `${l.name}(${l.tasks})`).join(" "));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  const listTasksText = (
    inArg: {
      column?: string;
      assignee?: string;
      label?: string;
      q?: string;
      include_archived?: boolean;
    },
    mine: boolean
  ): string => {
    const b = meta();
    let col = inArg.column ? resolveColumn(b.columns, inArg.column) : "";
    let assignee = mine ? agent : (inArg.assignee ?? "");
    if (assignee.toLowerCase() === "me") assignee = agent;
    const label = inArg.label ? resolveLabels(b.labels, [inArg.label])[0] : "";
    const tasks = s.tasks();
    const commentCounts = new Map<string, number>();
    const crows = s.db
      .query(`SELECT task_id,count(*) AS n FROM comments WHERE project=? GROUP BY task_id`)
      .all(s.projectID()) as Array<{ task_id: string; n: number }>;
    for (const r of crows) commentCounts.set(r.task_id, r.n);

    const fin = finishedSet(b.columns);
    const subs = subProgress(b.columns, tasks);
    const q = (inArg.q ?? "").toLowerCase();
    const lines: string[] = [];
    let hidden = 0;

    for (const c of b.columns) {
      for (const t of tasks) {
        if (
          t.column !== c.id ||
          (col && t.column !== col) ||
          (mine && fin.has(t.column)) ||
          (assignee &&
            !(
              t.assignee === assignee ||
              (assignee.toLowerCase() === "none" && !t.assignee)
            )) ||
          (label && !t.labels.includes(label)) ||
          (q && !`${t.id} ${t.title} ${t.description}`.toLowerCase().includes(q)) ||
          (!inArg.include_archived && archived(t, b.settings, fin))
        ) {
          continue;
        }
        if (t.human) {
          hidden++;
          continue;
        }
        let l = line(t, commentCounts.get(t.id) ?? 0);
        if (subs[t.id]) l += ` {sub-tasks ${subs[t.id]}}`;
        lines.push(l);
      }
    }
    let out = `${lines.length} task(s); ${urlNote}\n${lines.join("\n")}`;
    if (hidden > 0) out += `\n(${hidden} human-only task(s) hidden)`;
    return out;
  };

  srv.registerTool(
    "list_tasks",
    {
      description:
        "List tasks, one line each, in board order. Filters: column (id or name), assignee (me / none / name), label, q (text). Use get_task for the description and comments.",
      inputSchema: ListInputSchema,
      annotations: ro,
    },
    (args) => {
      try {
        return textResult(listTasksText(args, false));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "my_tasks",
    {
      description:
        "Your open tasks (assigned to you, not done or closed). Check this when resuming work.",
      annotations: ro,
    },
    () => {
      try {
        return textResult(listTasksText({}, true));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "next_task",
    {
      description:
        "Suggest what to work on next: your own in-progress task if you have one, otherwise the most urgent unassigned task in the todo column (priority, then due date, then board order). Returns the reason and a few alternatives. Follow with start_task.",
      annotations: ro,
    },
    () => {
      try {
        const b = meta();
        const tasks = s.tasks();
        const { best, reason, alts } = pickNext(b.columns, tasks, agent);
        if (!best) return textResult(`Nothing to pick up: ${reason}`);
        const out = [`Next: ${line(best, 0)} (${reason})`, `${link}${best.id}`];
        for (const a of alts) out.push(`alt: ${line(a, 0)}`);
        return textResult(out.join("\n"));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "get_task",
    {
      description:
        "Full task: description (markdown), checklist and comments. id accepts 12 or KB-12.",
      inputSchema: IDInputSchema,
      annotations: ro,
    },
    (args) => {
      try {
        const b = meta();
        const t = s.task(idOf(b, args.id));
        guard(b, t.id);
        const all = s.tasks();
        const out: string[] = [line(t, 0), `${link}${t.id}`];
        if (t.link) out.push(`link: ${t.link}`);
        if (t.branch) out.push(`branch: ${t.branch} (base: ${s.resolveParentBranch(t)})`);
        if (t.worktree) out.push(`worktree: ${t.worktree}`);
        if (t.handoff) out.push(`handoff: ${JSON.stringify(t.handoff)}`);
        if (t.commitMessage) out.push(`commit: ${t.commitMessage}`);
        if (t.plan) out.push(`plan: v${t.planVersion ?? 0} ${t.planStatus} (get_plan to read it)`);
        const parent = all.find((p) => p.id === t.parent);
        if (parent) out.push(`parent: ${parent.id} ${JSON.stringify(parent.title)}`);
        const kids = all.filter((k) => k.parent === t.id);
        if (kids.length > 0) {
          out.push(`sub-tasks (${subProgress(b.columns, all)[t.id]}):`);
          for (const k of kids) out.push(`- ${line(k, 0)}`);
        }
        t.checklist.forEach((c, i) => {
          out.push(`${i}. [${c.done ? "x" : " "}] ${c.text}`);
        });
        if (t.description) out.push("", t.description);
        for (const c of t.comments) {
          let head = `-- #${c.id} ${c.who}`;
          if (c.replyTo) head += ` (reply to #${c.replyTo})`;
          else if (c.quote) {
            head += ` on the plan [${c.section ?? ""}] ${JSON.stringify(c.quote)}`;
            if (c.resolved) head += " (resolved)";
          }
          out.push("", `${head}:`, c.text);
        }
        return textResult(out.join("\n"));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---- write tools ----

  const createOne = (b: Board, ti: z.infer<typeof AgentTaskInputSchema>, provision = true): Task => {
    const column = ti.column ? resolveColumn(b.columns, ti.column) : undefined;
    const labels = ti.labels ? resolveLabels(b.labels, ti.labels) : undefined;
    const priority = ti.priority ? ti.priority.trim().toLowerCase() : undefined;
    const parent = ti.parent?.trim() ? idOf(b, ti.parent) : undefined;
    const assignee = ti.assignee?.toLowerCase() === "me" ? agent : ti.assignee;
    const created = s.createTask(agent, "mcp", {
      title: ti.title,
      column,
      description: ti.description,
      priority,
      assignee,
      link: ti.link,
      branch: ti.branch,
      commitMessage: ti.commitMessage,
      labels,
      checklist: ti.checklist,
      parent,
    });
    if (provision && (!parent || s.handoffs.get(parent).state === "legacy")) s.ensureTaskBranch(created);
    return created;
  };

  srv.registerTool(
    "create_task",
    {
      description:
        "Create a task. Search first (list_tasks q=…) to avoid duplicates. Column and labels accept names in any case; assignee accepts me. Write the description in markdown: goal, approach, acceptance criteria; add a checklist for multi-step work. Pass parent to make it a sub-task of a top-level task (one level deep).",
      inputSchema: AgentTaskInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          guard(b, "", "create");
          const t = createOne(b, args);
          return textResult(taskStatus("Created", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "create_tasks",
    {
      description:
        "Create several tasks at once. A batch affecting a managed handoff is atomic. Other batches report errors per item.",
      inputSchema: CreateManySchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          guard(b, "", "create");
          if (args.tasks.length === 0 || args.tasks.length > 50) {
            throw new Error("pass between 1 and 50 tasks");
          }
          const made: string[] = [];
          const errs: string[] = [];
          const atomic = args.tasks.some((ti) => ti.parent?.trim() && s.handoffs.get(idOf(b, ti.parent)).state !== "legacy");
          args.tasks.forEach((ti, i) => {
            try {
              const t = createOne(b, ti, !atomic);
              made.push(`${t.id} ${JSON.stringify(t.title)}`);
            } catch (err) {
              if (atomic) throw err;
              errs.push(`task ${i} (${JSON.stringify(ti.title)}): ${(err as Error).message}`);
            }
          });
          let st = `Created ${made.length} task(s): ${made.join(", ")} · ${urlNote}`;
          if (errs.length > 0) st += `\n${errs.length} failed:\n${errs.join("\n")}`;
          return textResult(st);
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "update_task",
    {
      description:
        "Change task fields. Only the fields you pass change; labels and checklist replace the whole list (use update_progress to tick or add items). Use start_task / finish_task / move_task to change column.",
      inputSchema: AgentTaskPatchSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          guard(b, tid, "edit");
          const labels = args.labels ? resolveLabels(b.labels, args.labels) : undefined;
          const priority =
            args.priority !== undefined ? args.priority.trim().toLowerCase() : undefined;
          const assignee =
            args.assignee !== undefined && args.assignee.toLowerCase() === "me"
              ? agent
              : args.assignee;
          const parent =
            args.parent !== undefined && args.parent.trim() !== ""
              ? idOf(b, args.parent)
              : args.parent;
          const t = s.updateTask(agent, "mcp", {
            id: tid,
            title: args.title,
            description: args.description,
            priority,
            assignee,
            link: args.link,
            branch: args.branch,
            commitMessage: args.commitMessage,
            labels,
            checklist: args.checklist,
            parent,
          });
          return textResult(taskStatus("Updated", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "check_item",
    {
      description:
        "Mark one checklist item done (default) or not done. item is its index or (part of) its text.",
      inputSchema: CheckInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          guard(b, tid, "edit");
          const t = s.task(tid);
          const itemStr = args.item || (args.index !== undefined ? String(args.index) : "");
          const idx = findItem(t.checklist, itemStr);
          const cl = t.checklist.map((c, i) =>
            i === idx ? { ...c, done: args.done ?? true } : c
          );
          const updated = s.updateTask(agent, "mcp", { id: tid, checklist: cl });
          return textResult(taskStatus("Checked", updated, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "move_task",
    {
      description:
        "Move a task to another column (id or name) or reorder it within one (before = task id).",
      inputSchema: MoveInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          const before = args.before ? idOf(b, args.before) : undefined;
          const colId = resolveColumn(b.columns, args.column);
          const colIdx = b.columns.findIndex((c) => c.id === colId);
          const role = colRole(b.columns, colIdx);
          const perm = role === ROLE_DONE || role === ROLE_PENDING_MERGE ? "finish" : role === ROLE_CLOSED ? "close" : "move";
          guard(b, tid, perm);
          if (perm === "finish") noOpenSubs(tid);
          const t = s.moveTask(agent, "mcp", { id: tid, column: colId, before });
          return textResult(taskStatus("Moved", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "prepare_handoff",
    {
      description: "After stopping edits, record work remaining and request human confirmation of a handoff.",
      inputSchema: PrepareHandoffSchema,
    },
    (args) => {
      try {
        const id = idOf(meta(), args.id);
        const result = s.handoffs.prepare(agent, "mcp", { ...args, id });
        return { ...textResult(`Handoff pending · ${link}${id}\n${JSON.stringify(result)}`), structuredContent: { ...result } };
      } catch (err) { return errorResult(err); }
    }
  );

  srv.registerTool(
    "resume_task",
    {
      description: "Acquire the ready handoff with a random 32-byte token. Returns worktree (when present), snapshot and current checklist.",
      inputSchema: ResumeTaskSchema,
    },
    (args) => {
      try {
        const id = idOf(meta(), args.id);
        const result = s.handoffs.resume(agent, { ...args, id });
        return { ...textResult(`Task resumed · ${link}${id}\n${JSON.stringify(result)}`), structuredContent: { ...result } };
      } catch (err) { return errorResult(err); }
    }
  );

  srv.registerTool(
    "start_task",
    {
      description:
        "Start working on a task: assigns it to you, moves it to the in-progress column and posts your note (how you will approach it) as a comment. Refuses tasks assigned to someone else. Call this before you begin coding.",
      inputSchema: StartInputSchema,
    },
    (args) => {
      try {
        const b = meta();
        const tid = idOf(b, args.id);
        guard(b, tid, "edit", "move");
        const doing = colByRole(b.columns, "in_progress");
        if (!doing) {
          throw new Error("this board has no in-progress column; use move_task");
        }
        const note = args.note?.trim() && b.settings.perms.comment ? args.note : undefined;
        const { task, worktreeInfo } = s.startTask(agent, tid, doing.id, note);
        return textResult(
          taskStatus("Started", task, b) + (worktreeInfo ? `\nworktree: ${worktreeInfo}` : "")
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "update_progress",
    {
      description:
        "Report progress on a task in one call: tick checklist items (done = indexes or text), append new items (add), and post a markdown note as a comment.",
      inputSchema: ProgressInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          const doneItems = args.done ?? [];
          const addItems = args.add ?? [];
          const note = args.note?.trim() ?? "";
          const perms: string[] = [];
          if (doneItems.length + addItems.length > 0) perms.push("edit");
          if (note) perms.push("comment");
          if (perms.length === 0) throw new Error("pass a note, done items or new items");
          guard(b, tid, ...perms);
          let t = s.task(tid);
          if (doneItems.length + addItems.length > 0) {
            const cl = t.checklist.map((c) => ({ ...c }));
            for (const it of doneItems) {
              const idx = findItem(cl, it);
              cl[idx].done = true;
            }
            for (const rawAdd of addItems) {
              const trimmed = rawAdd.trim();
              if (trimmed) cl.push({ text: trimmed, done: false });
            }
            t = s.updateTask(agent, "mcp", { id: t.id, checklist: cl });
          }
          if (note) {
            s.addComment(agent, "mcp", { id: t.id, text: args.note! });
          }
          return textResult(taskStatus("Progress on", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "finish_task",
    {
      description:
        "Hand finished work back to review. With done=true and the finish permission, route tasks with a branch to pending merge when enabled or to done otherwise.",
      inputSchema: FinishInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          let t = s.task(tid);
          if (!args.summary.trim()) {
            throw new Error("summary is required: what changed and how it was verified");
          }
          const reviewCol = colByRole(b.columns, "review");
          let target = reviewCol;
          let perms = ["move", "comment"];
          if (args.done || !reviewCol) {
            target = approvedTaskColumn(b.columns, b.settings, t);
            perms = ["finish", "comment"];
          }
          const requestedMessage = args.commitMessage?.trim();
          if (args.link || requestedMessage) perms.push("edit");
          noOpenSubs(tid);
          try {
            guard(b, tid, ...perms);
          } catch (err) {
            if (!reviewCol && !args.done) {
              throw new Error(
                `${(err as Error).message}; this board has no review column, so finishing means moving to ${target?.name ?? "done"}`
              );
            }
            throw err;
          }
          if (t.handoff) {
            const lease = args.leases?.find((candidate) => idOf(b, candidate.id) === tid);
            if (!args.requestId || !lease || !target) {
              throw new HandoffError("INVALID_INPUT", "Hoàn thành task bàn giao cần mã phiên, request ID và cột đích.");
            }
            const column = target.id;
            const result = s.handoffs.finish(agent, { ...lease, id: tid, requestId: args.requestId },
              [column, args.summary, args.link, args.commitMessage],
              () => s.finishHandoffTask(agent, tid, column, args.summary, args.link, requestedMessage));
            return { ...textResult(taskStatus("Finished", s.task(tid), b)), structuredContent: { ...result } };
          }
          const commitMessage = s.completionCommitMessage(t, requestedMessage);
          if (args.link || t.commitMessage !== commitMessage) {
            t = s.updateTask(agent, "mcp", {
              id: t.id,
              ...(args.link ? { link: args.link } : {}),
              ...(t.commitMessage !== commitMessage ? { commitMessage } : {}),
            });
          }
          s.addComment(agent, "mcp", { id: t.id, text: args.summary });
          if (target && t.column !== target.id) {
            t = s.moveTask(agent, "mcp", { id: t.id, column: target.id });
          }
          return textResult(taskStatus("Finished", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "close_task",
    {
      description:
        "Close a task that won't be done (duplicate, obsolete, out of scope, won't fix): posts your reason as a comment and moves it to the closed column (Not planned on new boards). Not for finished work; use finish_task for that. Needs the close permission.",
      inputSchema: CloseInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          if (!args.reason.trim()) {
            throw new Error("reason is required: why this task won't be done");
          }
          const target = b.columns.find((c) => c.role === ROLE_CLOSED);
          if (!target) {
            throw new Error(
              "this board has no closed column; a human can set a column's role to Not planned in Settings → Columns"
            );
          }
          guard(b, tid, "close", "comment");
          let t = s.task(tid);
          s.addComment(agent, "mcp", { id: t.id, text: `Not planned: ${args.reason}` });
          if (t.column !== target.id) {
            t = s.moveTask(agent, "mcp", { id: t.id, column: target.id });
          }
          return textResult(taskStatus("Closed", t, b));
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "add_comment",
    {
      description:
        "Add a markdown comment to a task: progress notes, questions for the user, findings. Code blocks, mermaid and svg render in the UI. reply_to answers a comment (one level of threads), e.g. a reviewer's comment on a passage of the plan.",
      inputSchema: CommentToolInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          guard(b, tid, "comment");
          const c = s.addComment(agent, "mcp", {
            id: tid,
            text: args.text,
            reply_to: args.reply_to,
          });
          return textResult(`Commented on ${tid} (#${c.id}) · ${link}${tid}`);
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "list_plans",
    {
      description:
        "Plans on this board, one per task: id, status, version, title and the plan's one-line description, newest first. q ranks by BM25 relevance over title, description and body; regex filters and shows the matching line; status filters. Then get_plan id.",
      inputSchema: PlansInputSchema,
      annotations: ro,
    },
    (args) => {
      try {
        s.refreshPlans();
        const tasks = s.tasks();
        return textResult(listPlansText(tasks, args, link));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "get_plan",
    {
      description:
        "A task's implementation plan (markdown) with its status and version. Build only when the status is approved: a human approves plans on the board.",
      inputSchema: IDInputSchema,
      annotations: ro,
    },
    (args) => {
      try {
        const b = meta();
        let t = s.task(idOf(b, args.id));
        if (!t.plan) {
          return textResult(`${t.id} has no plan · ${link}${t.id}`);
        }
        if (t.planPath) {
          s.refreshPlans();
          t = s.task(t.id);
        }
        const body = t.planFormat === "html" ? planText(t.plan ?? "") : (t.plan ?? "");
        const file = t.planPath ? ` · file ${t.planPath}` : "";
        return textResult(
          `plan of ${t.id} ${JSON.stringify(t.title)}: v${t.planVersion ?? 0} ${t.planStatus ?? ""}${file} · ${link}${t.id}\n\n${body}${planComments(t)}`
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "set_plan",
    {
      description:
        "Attach or revise a task's implementation plan, or change its status. A plan is markdown/MDX (mermaid and code blocks render on the board) or an html-plan-report page (.plan/<task>.plan.html; shown as a page). Pass path to the file in the project (preferred) or body. A new or changed plan becomes a new version with status awaiting: a human reviews and approves it on the board; check get_plan before building. Front matter status: is honoured. Needs the edit permission.",
      inputSchema: PlanInputSchema.extend(HandoffLeasesSchema.shape),
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          guard(b, tid, "edit");
          const t = s.setPlan(agent, "mcp", {
            id: tid,
            path: args.path,
            body: args.body,
            status: args.status,
          });
          if (!t.plan) {
            return textResult(`Removed the plan of ${t.id} · ${link}${t.id}`);
          }
          let out = `Plan of ${t.id} is v${t.planVersion ?? 0} ${t.planStatus ?? ""} · ${link}${t.id}`;
          if (t.planPath) {
            out += ` · file ${t.planPath} (kept in sync: edit it and the board gets a new version)`;
          }
          return textResult(out);
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "validate_diagram",
    {
      description:
        "Check mermaid diagrams before putting them in a plan or comment: source=<mermaid>, or id=<task> for every mermaid block in its plan. Flags unknown types, missing flowchart direction, unquoted labels, unbalanced quotes/braces, bad ER relations, %%{init}%% themes and over-large flowcharts; accepts flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram and mindmap. Heuristic, not a full parse.",
      inputSchema: DiagramInputSchema,
      annotations: ro,
    },
    (args) => {
      try {
        if (args.source) {
          return textResult(validateDiagrams(args.source, true));
        }
        const b = meta();
        const t = s.task(idOf(b, args.id ?? ""));
        return textResult(validateDiagrams(t.plan ?? "", false));
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  srv.registerTool(
    "delete_task",
    {
      description: "Permanently delete a task and its comments. Only when the user explicitly asks.",
      inputSchema: IDInputSchema.extend(HandoffLeasesSchema.shape),
      annotations: { destructiveHint: true },
    },
    (args) => {
      try {
        return withLeases(args, () => {
          const b = meta();
          const tid = idOf(b, args.id);
          guard(b, tid, "delete");
          s.deleteTask(agent, "mcp", tid);
          return textResult(`Deleted ${tid}`);
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // ---- prompts ----

  srv.registerPrompt(
    "plan",
    {
      description:
        "Break a goal into kanban tasks on this board (tasks only; an implementation plan for one task is set_plan and the kanban-plan skill)",
      argsSchema: {
        goal: z.string().describe("what you want built or fixed"),
      },
    },
    ({ goal }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Break this into tasks on the kanban board: ${goal}\n\n` +
              "Call get_board, search list_tasks for related work, then create_tasks with 2–8 small, independently shippable tasks " +
              "(imperative titles, markdown descriptions with acceptance criteria, checklists, existing labels, sensible priorities). Reply with the task ids and urls.",
          },
        },
      ],
    })
  );

  srv.registerPrompt(
    "standup",
    {
      description: "Summarise board status: in progress, in review, blocked, next up",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Give me a short standup for this kanban board: call get_board and list_tasks, then summarise what is in progress (and by whom), " +
              "what is waiting in review, anything overdue or over its WIP limit, and what next_task suggests. Include task urls.",
          },
        },
      ],
    })
  );

  return srv;
}

export async function handleMcpRequest(
  db: KanbanDB,
  defaultProject: string,
  version: string,
  baseURL: string,
  req: Request
): Promise<Response> {
  if (req.method === "GET" || req.method === "DELETE") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }

  const url = new URL(req.url);
  const rawAgent = (url.searchParams.get("agent") ?? "").toLowerCase();
  const agent = NAME_RE.test(rawAgent) ? rawAgent : "agent";
  const pid = url.searchParams.get("project") || defaultProject || db.projects()[0]?.id || "";

  let store: ProjectStore;
  try {
    store = db.project(pid);
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }

  db.touch(agent);
  try {
    store.joinAgent(agent);
  } catch {
    // non-fatal
  }

  const server = createMcpServer(store, agent, version, baseURL);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close().catch(() => {});
  }
}
