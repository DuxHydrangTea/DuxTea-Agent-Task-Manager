import { describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  colByRole,
  colRole,
  findItem,
  normID,
  openSubs,
  pickNext,
  resolveColumn,
  resolveLabels,
  subProgress,
} from "../src/mcp/server";
import { listPlansText, planText } from "../src/mcp/plans";
import { validateDiagrams } from "../src/mcp/diagrams";
import {
  AgentTaskInputSchema,
  AgentTaskPatchSchema,
  CreateManySchema,
} from "../src/mcp/schemas";
import { createApp } from "../src/server/app";
import { ROLE_CLOSED, ROLE_DONE } from "../src/shared/constants";
import type { Column, Task } from "../src/shared/types";
import { TaskManagerDB } from "../src/store/db";
import { mcpDiagnosticURL, runMcpDiagnostics } from "../src/web/lib/mcp-diagnostics";

const cols: Column[] = [
  { id: "todo", name: "Todo", color: "#fff", role: "" },
  { id: "doing", name: "In Progress", color: "#fff", wip: 1, role: "" },
  { id: "review", name: "Review", color: "#fff", role: "" },
  { id: "done", name: "Done", color: "#fff", role: "" },
];

describe("MCP resolvers & pickNext", () => {
  test("resolves columns, roles, labels, IDs, and checklist items", () => {
    expect(resolveColumn(cols, "doing")).toBe("doing");
    expect(resolveColumn(cols, "In Progress")).toBe("doing");
    expect(resolveColumn(cols, "REVIEW")).toBe("review");
    expect(() => resolveColumn(cols, "wip")).toThrow(/doing \(In Progress\)/);

    expect(colByRole(cols, "todo")?.id).toBe("todo");
    expect(colByRole(cols, "in_progress")?.id).toBe("doing");
    expect(colByRole(cols, "review")?.id).toBe("review");
    expect(colByRole(cols, "done")?.id).toBe("done");

    expect(
      resolveLabels([{ name: "Bug", color: "#f00", tasks: 0 }], ["bug", "#BUG", "new"]).join(",")
    ).toBe("Bug,Bug,new");

    expect(normID("KB", "12")).toBe("KB-12");
    expect(normID("KB", " kb-12 ")).toBe("KB-12");
    expect(normID("KB", "KB-3")).toBe("KB-3");

    const cl = [
      { text: "write tests", done: false },
      { text: "write docs", done: false },
      { text: "ship", done: false },
    ];
    expect(findItem(cl, "SHIP")).toBe(2);
    expect(findItem(cl, "1")).toBe(1);
    expect(() => findItem(cl, "write")).toThrow(/more than one/);
    expect(() => findItem(cl, "9")).toThrow(/out of range/);
    expect(() => findItem(cl, " ")).toThrow(/required/);
  });

  test("pickNext skips human-only, respects priority/due/WIP, and picks own in-progress first", () => {
    const tasks: Task[] = [
      { id: "KB-1", title: "1", description: "", column: "todo", priority: "low", labels: [], checklist: [], comments: [], pos: 0, created: 0, updated: 0 },
      { id: "KB-2", title: "2", description: "", column: "todo", priority: "urgent", human: true, labels: [], checklist: [], comments: [], pos: 1, created: 0, updated: 0 },
      { id: "KB-3", title: "3", description: "", column: "todo", priority: "high", assignee: "bob", labels: [], checklist: [], comments: [], pos: 2, created: 0, updated: 0 },
      { id: "KB-4", title: "4", description: "", column: "todo", priority: "high", due: "2026-12-01", labels: [], checklist: [], comments: [], pos: 3, created: 0, updated: 0 },
      { id: "KB-5", title: "5", description: "", column: "todo", priority: "high", labels: [], checklist: [], comments: [], pos: 4, created: 0, updated: 0 },
      { id: "KB-6", title: "6", description: "", column: "doing", priority: "low", assignee: "bob", labels: [], checklist: [], comments: [], pos: 5, created: 0, updated: 0 },
    ];

    const res = pickNext(cols, tasks, "claude");
    expect(res.best?.id).toBe("KB-4");
    expect(res.alts.map((a) => a.id)).toEqual(["KB-5", "KB-1"]);
    expect(res.reason).toContain("WIP limit");

    const withUnknownPrio = [
      ...tasks,
      { id: "KB-7", title: "7", description: "", column: "todo", priority: "", labels: [], checklist: [], comments: [], pos: -1, created: 0, updated: 0 },
    ];
    expect(pickNext(cols, withUnknownPrio, "claude").best?.id).toBe("KB-4");

    const withClosed: Column[] = [
      { id: "closed", name: "Closed", color: "#888", role: ROLE_CLOSED },
      ...cols,
    ];
    expect(
      pickNext(withClosed, [
        ...tasks,
        { id: "KB-8", title: "8", description: "", column: "closed", priority: "low", assignee: "claude", labels: [], checklist: [], comments: [], pos: 6, created: 0, updated: 0 },
      ], "claude").best?.id
    ).toBe("KB-4");

    expect(
      withClosed.map((_, i) => colRole(withClosed, i))
    ).toEqual(["closed", "todo", "in_progress", "review", "done"]);

    const plain: Column[] = [
      { id: "closed", name: "Closed", color: "#888", role: ROLE_CLOSED },
      { id: "backlog", name: "Backlog", color: "#888", role: "" },
      { id: "next", name: "Next", color: "#888", role: "" },
      { id: "shipped", name: "Shipped", color: "#888", role: ROLE_DONE },
    ];
    expect(colByRole(plain, "in_progress")?.id).toBe("next");
    expect(colByRole(plain, "todo")?.id).toBe("backlog");

    const mineInProgress = [
      ...tasks,
      { id: "KB-7", title: "7", description: "", column: "doing", priority: "low", assignee: "claude", labels: [], checklist: [], comments: [], pos: 7, created: 0, updated: 0 },
    ];
    const r2 = pickNext(cols, mineInProgress, "claude");
    expect(r2.best?.id).toBe("KB-7");
    expect(r2.reason).toContain("already");
  });

  test("pickNext skips parents with open subtasks", () => {
    const tasks: Task[] = [
      { id: "KB-1", title: "1", description: "", column: "todo", priority: "urgent", labels: [], checklist: [], comments: [], pos: 0, created: 0, updated: 0 },
      { id: "KB-2", title: "2", description: "", column: "todo", priority: "low", parent: "KB-1", labels: [], checklist: [], comments: [], pos: 1, created: 0, updated: 0 },
      { id: "KB-3", title: "3", description: "", column: "todo", priority: "high", labels: [], checklist: [], comments: [], pos: 2, created: 0, updated: 0 },
      { id: "KB-4", title: "4", description: "", column: "done", priority: "medium", parent: "KB-3", labels: [], checklist: [], comments: [], pos: 3, created: 0, updated: 0 },
    ];
    const res = pickNext(cols, tasks, "claude");
    expect(res.best?.id).toBe("KB-3");
    expect(res.alts.map((a) => a.id)).toEqual(["KB-2"]);
    expect(subProgress(cols, tasks)).toEqual({ "KB-1": "0/1", "KB-3": "1/1" });
    expect(openSubs(cols, tasks).get("KB-1")?.length).toBe(1);
    expect(openSubs(cols, tasks).get("KB-3")).toBeUndefined();
  });

  test("agent schemas strip due date and restrict priority enum", () => {
    for (const schema of [AgentTaskInputSchema, AgentTaskPatchSchema, CreateManySchema]) {
      const jsonStr = JSON.stringify(z.toJSONSchema(schema));
      expect(jsonStr).not.toContain('"due"');
      expect(jsonStr).toContain('"urgent"');
      expect(jsonStr).toContain('"high"');
      expect(jsonStr).toContain('"medium"');
      expect(jsonStr).toContain('"low"');
    }
  });
});

async function mcpRpc(
  app: ReturnType<typeof createApp>,
  url: string,
  method: string,
  params: unknown,
  id = 1
) {
  const res = await app.request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    result?: {
      tools?: Array<{ name: string }>;
      content?: Array<{ text: string }>;
      messages?: Array<{ content: { text: string } }>;
      isError?: boolean;
    };
    error?: { message: string };
  };
}

describe("MCP Streamable HTTP endpoint", () => {
  test("requires finish permission for the merge queue and routes direct completion by branch", async () => {
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      db.addProject("Demo");
      const store = db.project("demo");
      const settings = store.meta().settings;
      store.saveSettings("me", { ...settings, allowMergeToBase: true });
      const code = store.createTask("me", "ui", { title: "Code change", branch: "feature", column: "doing" });
      const branchless = store.createTask("me", "ui", { title: "Already finished", column: "doing" });
      const app = createApp(db);
      const url = "http://127.0.0.1:7777/mcp?agent=codex&project=demo";
      const call = (name: string, args: object) => mcpRpc(app, url, "tools/call", { name, arguments: args });

      const denied = await call("move_task", { id: code.id, column: "pending_merge" });
      expect(denied.result?.isError).toBe(true);
      expect(store.task(code.id).column).toBe("doing");
      store.saveSettings("me", { ...store.meta().settings, perms: { ...settings.perms, finish: true } });
      const queued = await call("finish_task", { id: code.id, summary: "Verified", done: true });
      expect(queued.result?.isError).toBeUndefined();
      expect(store.task(code.id).column).toBe("pending_merge");
      expect(() => store.createTask("me", "ui", { title: "Skip approval", column: "pending_merge" })).toThrow(/Task mới/);
      expect(() => store.moveTask("me", "ui", { id: code.id, column: "done" })).toThrow(/Hãy merge nhánh/);

      const finished = await call("finish_task", { id: branchless.id, summary: "Verified", done: true });
      expect(finished.result?.isError).toBeUndefined();
      expect(store.task(branchless.id).column).toBe("done");
      expect(store.counts().open).toBe(1);
    } finally {
      db.close();
    }
  });

  test("only the acquired handoff lease can edit, finish or create related work", async () => {
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      db.addProject("Demo", "");
      const store = db.project("demo");
      store.joinAgent("alpha");
      store.joinAgent("beta");
      const task = store.createTask("me", "ui", { title: "Transfer via MCP", column: "doing", assignee: "alpha", checklist: ["One"] });
      const app = createApp(db);
      const call = (agent: string, name: string, args: object) => mcpRpc(
        app, `http://127.0.0.1:7777/mcp?agent=${agent}&project=demo`, "tools/call", { name, arguments: args },
      );
      const request = (expectedRevision: number) => ({ id: task.id, expectedRevision, requestId: randomUUID() });
      const opening = await call("alpha", "prepare_handoff", { ...request(0), note: "Finish checklist", target: "beta" });
      expect(opening.result?.content?.[0].text).toContain("Handoff pending");

      const attempts: Array<[string, object]> = [
        ["update_task", { id: task.id, title: "Editing" }],
        ["check_item", { id: task.id, item: "0" }],
        ["update_progress", { id: task.id, done: ["0"], note: "bad" }],
        ["add_comment", { id: task.id, text: "bad" }],
        ["set_plan", { id: task.id, body: "bad" }],
        ["start_task", { id: task.id }],
        ["move_task", { id: task.id, column: "review" }],
        ["close_task", { id: task.id, reason: "bad" }],
        ["finish_task", { id: task.id, summary: "bad" }],
        ["create_task", { parent: task.id, title: "bad" }],
        ["create_tasks", { tasks: [{ title: "Would roll back" }, { title: "bad", parent: task.id }] }],
        ["delete_task", { id: task.id }],
      ];
      const before = store.task(task.id);
      for (const [name, args] of attempts) expect((await call("alpha", name, args)).result?.isError).toBe(true);
      expect(store.tasks()).toHaveLength(1);
      expect(store.task(task.id)).toEqual(before);

      store.handoffs.confirm("me", { ...request(1), stopped: true, target: "beta" });
      expect((await call("beta", "next_task", {})).result?.content?.[0].text).toContain("resume_task");
      const token = randomBytes(32).toString("base64url");
      expect((await call("beta", "resume_task", { ...request(2), token })).result?.content?.[0].text).toContain("Task resumed");
      const leases = [{ id: task.id, expectedRevision: 3, token }];
      expect((await call("alpha", "update_progress", { id: task.id, done: ["0"], leases })).result?.isError).toBe(true);
      expect((await call("beta", "update_progress", { id: task.id, done: ["0"], leases })).result?.isError).toBeUndefined();
      expect(store.task(task.id).checklist[0].done).toBe(true);
      const finish = { id: task.id, leases, requestId: randomUUID(), summary: "Checked the work" };
      expect((await call("beta", "create_task", { parent: task.id, title: "Open subtask", leases })).result?.isError).toBeUndefined();
      expect((await call("beta", "finish_task", finish)).result?.isError).toBe(true);
      expect(store.task(task.id).handoff?.state).toBe("active");
      expect(store.task(task.id).comments).toHaveLength(0);
      const child = store.tasks().find((item) => item.parent === task.id)!;
      store.moveTask("me", "ui", { id: child.id, column: "done" });
      expect((await call("beta", "finish_task", finish)).result?.content?.[0].text).toContain("Finished");
      expect((await call("beta", "finish_task", finish)).result?.content?.[0].text).toContain("Finished");
      const done = store.task(task.id);
      expect(done.column).toBe("review");
      expect(done.handoff?.state).toBe("inactive");
      expect(done.commitMessage).toBe(`${task.id}: ${task.title}`);
      expect(done.comments.map((comment) => comment.text)).toEqual(["Checked the work"]);
      expect(JSON.stringify(store.board())).not.toContain(token);
    } finally {
      db.close();
    }
  });

  test("board diagnostics distinguish health, MCP handshake, and tool discovery", async () => {
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      db.addProject("Demo", "");
      const app = createApp(db);
      const origin = "http://127.0.0.1:7777";
      const signal = AbortSignal.timeout(5_000);
      const probe = async (project: string, interceptTools = false) => {
        const entries: Array<{ stage: string; ok: boolean; detail: string }> = [];
        await runMcpDiagnostics(mcpDiagnosticURL(origin, project, "codex"), signal, (stage, result) => {
          entries.push({ stage, ...result });
        }, async (url, options) => {
          const body = options?.body ? JSON.parse(String(options.body)) : undefined;
          if (interceptTools && body?.method === "tools/list") {
            return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [] } });
          }
          return app.request(url, options);
        });
        return entries;
      };

      expect(await probe("demo")).toEqual([
        { stage: "health", ok: true, detail: expect.any(String) },
        { stage: "initialize", ok: true, detail: expect.any(String) },
        { stage: "tools", ok: true, detail: expect.stringContaining("get_board") },
      ]);
      expect(await probe("unknown")).toEqual([
        { stage: "health", ok: true, detail: expect.any(String) },
        { stage: "initialize", ok: false, detail: expect.any(String) },
      ]);
      expect((await probe("demo", true)).at(-1)).toEqual({
        stage: "tools", ok: false, detail: expect.stringContaining("get_board"),
      });
    } finally {
      db.close();
    }
  });

  test("start_task leaves the task untouched when worktree setup fails", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-mcp-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      db.addProject("Demo", "");
      const s = db.project("demo");
      s.saveSettings("me", { ...s.meta().settings, useWorktrees: true });
      const task = s.createTask("me", "ui", { title: "Start with a worktree" });
      const app = createApp(db, { defaultProject: "demo", version: "0.1.0", baseURL: "http://127.0.0.1:7777" });
      const url = "http://127.0.0.1:7777/mcp?agent=codex&project=demo";
      const args = { name: "start_task", arguments: { id: task.id, note: "Starting implementation" } };

      const failed = await mcpRpc(app, url, "tools/call", args);
      expect(failed.result?.isError).toBe(true);
      expect(failed.result?.content?.[0].text).toContain("repo Git hợp lệ");
      expect(s.task(task.id)).toEqual(task);

      s.saveSettings("me", { ...s.meta().settings, useWorktrees: false });
      const retry = await mcpRpc(app, url, "tools/call", args);
      expect(retry.result?.content?.[0].text).toContain(`Started ${task.id}`);
      const started = s.task(task.id);
      expect(started.assignee).toBe("codex");
      expect(started.column).toBe("doing");
      expect(started.comments.map((comment) => comment.text)).toEqual(["Starting implementation"]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("handles initialize, tools/list, 4-call agent loop, guardrails, and prompts", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-mcp-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      db.addProject("Demo", "");
      const s = db.project("demo");
      s.createTask("me", "ui", { title: "Secret task", human: true });
      const app = createApp(db, { defaultProject: "demo", version: "0.1.0", baseURL: "http://127.0.0.1:7777" });
      const mcpUrl = "http://127.0.0.1:7777/mcp?agent=opencode&project=demo";

      const init = await mcpRpc(app, mcpUrl, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0" },
      });
      expect(init.error).toBeUndefined();

      // Agent should auto-join members and be marked live
      expect(s.meta().members.some((m) => m.name === "opencode" && m.agent)).toBe(true);
      expect(db.seenCopy().opencode).toBeGreaterThan(0);

      const toolsList = await mcpRpc(app, mcpUrl, "tools/list", {}, 2);
      const toolNames = (toolsList.result?.tools ?? []).map((t) => t.name);
      expect(toolNames).toContain("get_board");
      expect(toolNames).toContain("next_task");
      expect(toolNames).toContain("start_task");
      expect(toolNames).toContain("update_progress");
      expect(toolNames).toContain("finish_task");

      const created = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        {
          name: "create_task",
          arguments: { title: "Build MCP endpoint", checklist: ["write tests", "verify"] },
        },
        3
      );
      expect(created.result?.isError).toBeUndefined();
      expect(created.result?.content?.[0].text).toContain("KB-2");

      // next_task skips KB-1 (human-only) and picks KB-2
      const next = await mcpRpc(app, mcpUrl, "tools/call", { name: "next_task", arguments: {} }, 4);
      expect(next.result?.content?.[0].text).toContain("KB-2");
      expect(next.result?.content?.[0].text).not.toContain("KB-1");

      // start_task -> update_progress -> finish_task
      const started = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "start_task", arguments: { id: "2", note: "Starting implementation" } },
        5
      );
      expect(started.result?.content?.[0].text).toContain("Started KB-2");

      const prog = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "update_progress", arguments: { id: "KB-2", done: ["write tests"], note: "Tests pass" } },
        6
      );
      expect(prog.result?.content?.[0].text).toContain("checklist 1/2");

      const finished = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "finish_task", arguments: { id: "KB-2", summary: "All verified" } },
        7
      );
      expect(finished.result?.content?.[0].text).toContain("Finished KB-2");
      expect(s.task("KB-2").column).toBe("review");
      expect(s.task("KB-2").commitMessage).toBe(`KB-2: ${s.task("KB-2").title}`);

      // Human-only protection
      const humanDenied = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "start_task", arguments: { id: "KB-1" } },
        8
      );
      expect(humanDenied.result?.isError).toBe(true);
      expect(humanDenied.result?.content?.[0].text).toContain("human-only");

      // Permission denial: delete is off by default
      const delDenied = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "delete_task", arguments: { id: "KB-2" } },
        9
      );
      expect(delDenied.result?.isError).toBe(true);
      expect(delDenied.result?.content?.[0].text).toContain("permission denied");

      // Prompt check
      const promptRes = await mcpRpc(
        app,
        mcpUrl,
        "prompts/get",
        { name: "plan", arguments: { goal: "Add search" } },
        10
      );
      expect(promptRes.result?.messages?.[0].content.text).toContain("Add search");

      // Plan tools + validate_diagram + HTML CSP endpoint
      const setPlanRes = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        {
          name: "set_plan",
          arguments: {
            id: "KB-2",
            body: "# Search Plan\n\nRank tasks with BM25.\n\n```mermaid\nflowchart LR\n  A --> B\n```",
          },
        },
        11
      );
      expect(setPlanRes.result?.content?.[0].text).toContain("Plan of KB-2 is v1 awaiting");

      const listPlansRes = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "list_plans", arguments: { q: "bm25" } },
        12
      );
      expect(listPlansRes.result?.content?.[0].text).toContain("1 plan(s)");
      expect(listPlansRes.result?.content?.[0].text).toContain("KB-2");

      const getPlanRes = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "get_plan", arguments: { id: "KB-2" } },
        13
      );
      expect(getPlanRes.result?.content?.[0].text).toContain("Rank tasks with BM25.");

      const valRes = await mcpRpc(
        app,
        mcpUrl,
        "tools/call",
        { name: "validate_diagram", arguments: { id: "KB-2" } },
        14
      );
      expect(valRes.result?.content?.[0].text).toContain("1 diagram(s): no known problems");

      // HTML plan endpoint sets sandbox CSP header
      s.setPlan("me", "ui", {
        id: "KB-2",
        body: "<!DOCTYPE html><html><body><h1>HTML Plan</h1></body></html>",
      });
      const htmlPlanRes = await app.request("http://127.0.0.1:7777/api/p/demo/plan/KB-2");
      expect(htmlPlanRes.status).toBe(200);
      expect(htmlPlanRes.headers.get("content-security-policy")).toContain("sandbox");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns 405 Method Not Allowed for GET and DELETE on stateless /mcp", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-mcp-405-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      db.addProject("Demo", "");
      const app = createApp(db, { defaultProject: "demo", version: "0.1.0", baseURL: "http://127.0.0.1:7777" });
      const mcpUrl = "http://127.0.0.1:7777/mcp?agent=gemini&project=demo";

      const getRes = await app.request(mcpUrl, {
        method: "GET",
        headers: { Accept: "text/event-stream" },
      });
      expect(getRes.status).toBe(405);
      expect(getRes.headers.get("allow")).toBe("POST");

      const delRes = await app.request(mcpUrl, { method: "DELETE" });
      expect(delRes.status).toBe(405);
      expect(delRes.headers.get("allow")).toBe("POST");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("listPlansText BM25, regex, planText, and validateDiagrams heuristics", () => {
    const tasks: Task[] = [
      {
        id: "KB-1",
        title: "Offline",
        description: "",
        column: "todo",
        priority: "medium",
        plan: "# Offline task list\n\nQueue edits in SQLite.\n\n## Steps\nUse a sync worker.",
        planStatus: "awaiting",
        planVersion: 2,
        labels: [],
        checklist: [],
        comments: [],
        pos: 0,
        created: 1,
        updated: 2,
      },
      {
        id: "KB-2",
        title: "Page",
        description: "",
        column: "todo",
        priority: "medium",
        planFormat: "html",
        planStatus: "draft",
        planVersion: 1,
        plan: '<!DOCTYPE html><html><head><style>.x{}</style></head><body><nav>Nav</nav><h1>Cache &amp; prompts</h1><p class="lede">Reuse prompt cache.</p><script>1</script></body></html>',
        labels: [],
        checklist: [],
        comments: [],
        pos: 1,
        created: 1,
        updated: 1,
      },
    ];
    expect(planText('<!DOCTYPE html><html><head><style>x{}</style></head><body><nav>On this page</nav><h1>Fix &amp; ship</h1><script>1</script></body></html>')).toBe("Fix & ship");
    expect(listPlansText(tasks, { q: "sqlite" }, "u/")).toContain("1 plan(s)");
    expect(listPlansText(tasks, { regex: "(?i)sync" }, "u/")).toContain("match: Use a sync worker.");
    expect(validateDiagrams("graph TD\nA --> B", true)).toContain("use flowchart instead of graph");
  });
});
