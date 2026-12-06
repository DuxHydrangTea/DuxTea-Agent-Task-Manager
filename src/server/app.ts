import { mountCodeMode } from "../code-mode/routes";
import { CodeMode } from "../code-mode/service";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { handleMcpRequest, legacyMcpProject } from "../mcp/server";
import type {
  Board,
  Column,
  CommentInput,
  Label,
  Member,
  MoveInput,
  PlanInput,
  ProjectSummary,
  RenameInput,
  Settings,
  TaskInput,
  TaskPatch,
} from "../shared/types";
import type { TaskManagerDB } from "../store/db";
import type { ProjectStore } from "../store/store";
import { readTaskGitStatus } from "../store/git-status";
import { GitPushError, previewBasePush, pushBaseBranch } from "../store/git-push";
import { HandoffError, handoffErrorStatus } from "../store/handoffs";
import { serveStaticAsset } from "./assets";
import { mountCodingAgent } from "./coding-agent";
import { localOnly } from "./middleware";
import { SSEHub } from "./sse";

type OpFn = (store: ProjectStore, who: string, body: unknown) => unknown;

const ops: Record<string, OpFn> = {
  create_task: (s, who, body) => s.createTask(who, "ui", body as TaskInput),
  update_task: (s, who, body) => s.updateTask(who, "ui", body as TaskPatch),
  move_task: (s, who, body) => s.moveTask(who, "ui", body as MoveInput),
  approve_task: (s, who, body) => {
    const { id } = (body ?? {}) as { id?: string };
    return s.approveTask(who, id ?? "");
  },
  merge_task: (s, who, body) => {
    const { id } = (body ?? {}) as { id?: string };
    return s.mergeTask(who, id ?? "");
  },
  delete_task: (s, who, body) => {
    const { id } = (body ?? {}) as { id?: string };
    s.deleteTask(who, "ui", id ?? "");
    return null;
  },
  add_comment: (s, who, body) => s.addComment(who, "ui", body as CommentInput),
  resolve_comment: (s, who, body) => {
    const { task, id, resolved } = (body ?? {}) as {
      task?: string;
      id?: number;
      resolved?: boolean;
    };
    s.resolveComment(who, "ui", task ?? "", id ?? 0, Boolean(resolved));
    return null;
  },
  delete_comment: (s, who, body) => {
    const { task, id } = (body ?? {}) as { task?: string; id?: number };
    s.deleteComment(who, "ui", task ?? "", id ?? 0);
    return null;
  },
  set_plan: (s, who, body) => s.setPlan(who, "ui", body as PlanInput),
  set_human: (s, who, body) => {
    const { id, human } = (body ?? {}) as { id?: string; human?: boolean };
    return s.updateTask(who, "ui", { id: id ?? "", human: Boolean(human) });
  },
  save_settings: (s, who, body) => {
    s.saveSettings(who, body as Settings);
    return null;
  },
  save_columns: (s, who, body) => {
    s.saveColumns(who, body as Column[]);
    return null;
  },
  save_members: (s, who, body) => {
    s.saveMembers(who, body as Member[]);
    return null;
  },
  save_labels: (s, who, body) => {
    s.saveLabels(who, body as Label[]);
    return null;
  },
  rename_label: (s, who, body) => {
    s.renameLabel(who, body as RenameInput);
    return null;
  },
  delete_all_tasks: (s, who) => {
    s.deleteAllTasks(who);
    return null;
  },
  import: (s, who, body) => {
    s.importBoard(who, body as Board);
    return null;
  },
};

const handoffRequest = { requestId: z.string().uuid(), expectedRevision: z.number().int().nonnegative() };
const coordinatorHandoff = z.discriminatedUnion("action", [
  z.object({ ...handoffRequest, action: z.literal("recover"), note: z.string(), target: z.string().optional() }),
  z.object({ ...handoffRequest, action: z.literal("confirm"), target: z.string(), stopped: z.boolean() }),
  z.object({ ...handoffRequest, action: z.literal("cancel"), stopped: z.boolean() }),
  z.object({ ...handoffRequest, action: z.literal("close"), reason: z.string(), stopped: z.boolean() }),
]);

function operationError(c: Context, err: unknown) {
  if (err instanceof HandoffError) {
    return c.json({ code: err.code, error: err.message, current: err.current }, handoffErrorStatus[err.code]);
  }
  return c.json({ error: (err as Error).message }, 400);
}

const MAX_META_BODY = 1 << 20; // 1 MiB
const MAX_OP_BODY = 20 << 20; // 20 MiB

async function readJsonBody(req: Request, maxBytes: number): Promise<unknown> {
  const lenHeader = req.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > maxBytes) {
    throw new Error("request body too large");
  }
  const buf = await req.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    throw new Error("request body too large");
  }
  if (buf.byteLength === 0) return {};
  return JSON.parse(new TextDecoder().decode(buf));
}

export interface AppOptions {
  pairingCode?: string;
  defaultProject?: string;
  version?: string;
  baseURL?: string;
}

/** Creates the Hono application instance with core HTTP routes, SSE, and MCP. */
export function createApp(db?: TaskManagerDB, options: AppOptions = {}): Hono {
  const app = new Hono();

  app.use("*", localOnly);

  app.get("/api/health", (c) => {
    return c.json({ ok: true, name: "duxtea-agent-task-manager", runtime: "bun" });
  });

  if (!db) {
    return app;
  }

  const codeMode = new CodeMode(db, options.pairingCode);
  mountCodeMode(app, codeMode);
  const hub = new SSEHub();
  db.notify = (project, event) => hub.publish(project, event);
  mountCodingAgent(app, db);

  app.all("/mcp", async (c) => {
    const reqUrl = new URL(c.req.url);
    const pid = legacyMcpProject(db, options.defaultProject ?? "", reqUrl);
    if (codeMode.settings(pid).exclusive) {
      return c.json({ error: "This project uses Code Mode. Connect to /mcp/code with a project credential." }, 403);
    }
    const baseURL = options.baseURL ?? reqUrl.origin;
    return handleMcpRequest(
      db,
      options.defaultProject ?? "",
      options.version ?? "dev",
      baseURL,
      c.req.raw
    );
  });

  app.get("/api/events", (c) => {
    const stream = hub.createStream(c.req.raw.signal);
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });

  app.get("/api/projects", (c) => {
    try {
      const projects = db.projects();
      const out: ProjectSummary[] = projects.map((p) => {
        try {
          const store = db.project(p.id);
          const { open, total } = store.counts();
          return { ...p, open, total };
        } catch {
          return { ...p, open: 0, total: 0 };
        }
      });
      return c.json({ projects: out });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/projects/add", async (c) => {
    try {
      const body = (await readJsonBody(c.req.raw, MAX_META_BODY)) as {
        name?: string;
        dir?: string;
      };
      const project = db.addProject(body.name ?? "", body.dir ?? "");
      return c.json(project);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/projects/rename", async (c) => {
    try {
      const body = (await readJsonBody(c.req.raw, MAX_META_BODY)) as {
        id?: string;
        name?: string;
      };
      db.renameProject(body.id ?? "", body.name ?? "");
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/projects/remove", async (c) => {
    try {
      const body = (await readJsonBody(c.req.raw, MAX_META_BODY)) as { id?: string };
      db.removeProject(body.id ?? "");
      return c.json({ ok: true });
    } catch (err) {
      return operationError(c, err);
    }
  });

  app.get("/api/search", (c) => {
    try {
      const q = c.req.query("q") ?? "";
      return c.json(db.search(q, 40));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/p/:pid/plan/:id", (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
    try {
      const t = store.task(c.req.param("id"));
      if (t.planFormat !== "html") {
        return c.text("no HTML plan", 404);
      }
      return new Response(t.plan ?? "", {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals; frame-ancestors 'self'",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-cache",
        },
      });
    } catch {
      return c.text("no HTML plan", 404);
    }
  });

  app.get("/api/p/:pid/export", (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
    try {
      const board = store.board();
      board.events = [];
      board.seen = {};
      delete board.sync;
      return new Response(JSON.stringify(board, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="tasks-${store.projectID()}.json"`,
        },
      });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/p/:pid/board", (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
    try {
      const board = store.board();
      const unreadAfter = c.req.query("activityAfter");
      if (unreadAfter !== undefined) {
        const after = Number(unreadAfter);
        if (!/^\d+$/.test(unreadAfter) || !Number.isSafeInteger(after)) {
          return c.json({ error: "Mốc đọc hoạt động không hợp lệ." }, 400);
        }
        board.unreadActivity = store.countUnreadActivity(after, board.events[0]?.id ?? 0);
      }
      for (const task of board.tasks) {
        if (task.planFormat === "html") {
          task.plan = "";
        }
      }
      return c.json(board);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/p/:pid/tasks/:id/git", async (c) => {
    try {
      const pid = db.resolveProjectId(c.req.param("pid"));
      const store = db.project(pid);
      const project = db.projects().find((p) => p.id === pid);
      const task = store.task(c.req.param("id"));
      const baseBranch = store.meta().settings.baseBranch?.trim() || "main";
      const status = await readTaskGitStatus(project?.dir, task.branch?.trim(), baseBranch);
      c.header("Cache-Control", "no-store");
      return c.json(status);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/p/:pid/worktrees", (c) => {
    try {
      const store = db.project(c.req.param("pid"));
      c.header("Cache-Control", "no-store");
      return c.json(store.worktreeStatuses());
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.on(["GET", "POST"], "/api/p/:pid/git/push", async (c) => {
    const pid = db.resolveProjectId(c.req.param("pid"));
    const project = db.projects().find((entry) => entry.id === pid);
    if (!project) return c.json({ error: "Không tìm thấy dự án." }, 404);
    try {
      const base = db.project(pid).meta().settings.baseBranch?.trim() || "main";
      c.header("Cache-Control", "no-store");
      if (c.req.method === "GET") return c.json(await previewBasePush(project.dir, pid, base));
      const data = await readJsonBody(c.req.raw, 1024) as { token?: unknown } | null;
      if (typeof data?.token !== "string" || !/^[0-9a-f]{64}$/.test(data.token)) {
        return c.json({ error: "Mở Sync và xác nhận đích push trước khi tiếp tục." }, 400);
      }
      return c.json(await pushBaseBranch(project.dir, pid, base, data.token));
    } catch (err) {
      if (err instanceof GitPushError) return c.json({ error: err.message }, err.status);
      return c.json({ error: "Không thể xử lý yêu cầu Sync Git." }, 400);
    }
  });

  app.get("/api/p/:pid/tasks/:id/handoff", (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ code: "NOT_FOUND", error: (err as Error).message }, 404);
    }
    try {
      const id = c.req.param("id");
      const history = store.handoffs.history(id);
      const task = store.task(id);
      c.header("Cache-Control", "no-store");
      return c.json({ handoff: task.handoff ?? { state: "legacy", revision: 0 }, history, git: store.handoffs.inspect(task) });
    } catch (err) {
      return operationError(c, err);
    }
  });

  app.post("/api/p/:pid/tasks/:id/handoff", async (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ code: "NOT_FOUND", error: (err as Error).message }, 404);
    }
    try {
      const body = await readJsonBody(c.req.raw, MAX_OP_BODY).catch(() => {
        throw new HandoffError("INVALID_INPUT", "Nội dung yêu cầu bàn giao phải là JSON hợp lệ.");
      });
      const parsed = coordinatorHandoff.safeParse(body);
      if (!parsed.success) throw new HandoffError("INVALID_INPUT", "Yêu cầu bàn giao không hợp lệ.");
      const who = db.me();
      const id = c.req.param("id");
      const data = parsed.data;
      switch (data.action) {
        case "recover": return c.json(store.handoffs.prepare(who, "ui", { ...data, id }));
        case "confirm": return c.json(store.handoffs.confirm(who, { ...data, id }));
        case "cancel": return c.json(store.handoffs.confirm(who, { ...data, id }, true));
        case "close":
          return c.json(store.handoffs.close(who, { ...data, id }, (column) => store.moveHandoffTask(id, column)));
      }
    } catch (err) {
      return operationError(c, err);
    }
  });

  app.post("/api/p/:pid/:op", async (c) => {
    let store: ProjectStore;
    try {
      store = db.project(c.req.param("pid"));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
    const opName = c.req.param("op");
    const fn = ops[opName];
    if (!fn) {
      return c.text("unknown op", 404);
    }
    try {
      const body = await readJsonBody(c.req.raw, MAX_OP_BODY);
      const out = fn(store, db.me(), body);
      return c.json(out ?? { ok: true });
    } catch (err) {
      return operationError(c, err);
    }
  });

  app.get("*", (c) => {
    const res = serveStaticAsset(new URL(c.req.url).pathname);
    return res ?? c.text("Not Found", 404);
  });

  return app;
}
