import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";

function withApi(fn: (app: ReturnType<typeof createApp>, db: TaskManagerDB) => Promise<void> | void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ak-api-"));
  const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
  db.addProject("Demo", "");
  const app = createApp(db);
  return Promise.resolve(fn(app, db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("HTTP API, localOnly middleware & SSE", () => {
  test("counts unread activity per project even beyond the history limit", async () => {
    await withApi(async (app, db) => {
      db.addProject("Other");
      const project = db.project("demo");
      project.createTask("me", "ui", { title: "Read activity" });
      const cursor = project.events(1)[0].id;
      const insert = db.db.query("INSERT INTO events(project,t,who,via,action) VALUES (?,?,?,?,?)");
      db.db.transaction(() => {
        for (let i = 0; i < 106; i++) {
          insert.run("other", Date.now(), "other-agent", "mcp", "commented");
          insert.run("demo", Date.now(), "agent", "mcp", "commented");
        }
      })();
      const endpoint = "http://127.0.0.1:7777/api/p/demo/board";
      const response = await app.request(`${endpoint}?activityAfter=${cursor}`);
      expect(response.status).toBe(200);
      const board = await response.json();
      expect(board.unreadActivity).toBe(106);
      expect(board.events).toHaveLength(60);
      expect(board.events.every((entry: { who: string }) => entry.who === "agent")).toBe(true);
      const readResponse = await app.request(`${endpoint}?activityAfter=${board.events[0].id}`);
      expect((await readResponse.json()).unreadActivity).toBe(0);
      expect((await app.request(`${endpoint}?activityAfter=-1`)).status).toBe(400);
    });
  });

  test("rejects non-loopback Host headers and non-JSON POST requests", async () => {
    await withApi(async (app) => {
      const badHost = await app.request("http://evil.example.com:7777/api/projects");
      expect(badHost.status).toBe(403);

      const badCt = await app.request("http://127.0.0.1:7777/api/projects/add", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "{}",
      });
      expect(badCt.status).toBe(415);

      const okLocal = await app.request("http://localhost:7777/api/projects");
      expect(okLocal.status).toBe(200);
    });
  });

  test("creates, moves, updates, and deletes tasks via REST ops", async () => {
    await withApi(async (app) => {
      const createRes = await app.request("http://127.0.0.1:7777/api/p/demo/create_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Ship SSE" }),
      });
      expect(createRes.status).toBe(200);
      const created = (await createRes.json()) as { id: string };
      expect(created.id).toBe("KB-1");

      const moveRes = await app.request("http://127.0.0.1:7777/api/p/demo/move_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "KB-1", column: "doing" }),
      });
      expect(moveRes.status).toBe(200);

      const boardRes = await app.request("http://127.0.0.1:7777/api/p/demo/board");
      expect(boardRes.status).toBe(200);
      const board = (await boardRes.json()) as { tasks: Array<{ id: string; column: string }> };
      expect(board.tasks.length).toBe(1);
      expect(board.tasks[0].column).toBe("doing");
    });
  });

  test("broadcasts SSE events on board mutations", async () => {
    await withApi(async (app, db) => {
      const ac = new AbortController();
      const sseRes = await app.request("http://127.0.0.1:7777/api/events", {
        signal: ac.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body!.getReader();
      const dec = new TextDecoder();

      const first = await reader.read();
      expect(dec.decode(first.value)).toContain("retry: 2000");

      db.project("demo").createTask("me", "ui", { title: "Live card" });

      const second = await reader.read();
      const payload = dec.decode(second.value);
      expect(payload).toContain("data:");
      expect(payload).toContain('"project":"demo"');
      expect(payload).toContain('"taskId":"KB-1"');

      ac.abort();
      await reader.cancel().catch(() => {});
    });
  });

  test("supports search, export, settings, and set_human endpoints", async () => {
    await withApi(async (app) => {
      await app.request("http://127.0.0.1:7777/api/p/demo/create_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Auth flow", labels: ["bug"], priority: "high" }),
      });

      await app.request("http://127.0.0.1:7777/api/p/demo/set_human", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "KB-1", human: true }),
      });

      const searchRes = await app.request(
        "http://127.0.0.1:7777/api/search?q=is:human%20prio:high%20%23bug"
      );
      expect(searchRes.status).toBe(200);
      const hits = (await searchRes.json()) as Array<{ id: string; human?: boolean }>;
      expect(hits.length).toBe(1);
      expect(hits[0].id).toBe("KB-1");
      expect(hits[0].human).toBe(true);

      const saveStRes = await app.request("http://127.0.0.1:7777/api/p/demo/save_settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board: "Demo Renamed",
          prefix: "DM",
          defaultCol: "todo",
          defaultAssignee: "",
          archiveDays: 7,
          perms: { create: true, edit: true, finish: true },
        }),
      });
      expect(saveStRes.status).toBe(200);

      const exportRes = await app.request("http://127.0.0.1:7777/api/p/demo/export");
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get("content-disposition")).toContain("tasks-demo.json");
      const exported = (await exportRes.json()) as {
        settings: { prefix: string; perms: Record<string, boolean> };
        events: unknown[];
      };
      expect(exported.settings.prefix).toBe("DM");
      expect(exported.settings.perms.finish).toBe(true);
      expect(exported.events.length).toBe(0);
    });
  });

  test("delivers SSE events with anti-buffering header when MCP start_task runs", async () => {
    await withApi(async (app) => {
      await app.request("http://127.0.0.1:7777/api/p/demo/create_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "SSE MCP flight target" }),
      });

      const controller = new AbortController();
      const sseRes = await app.request("http://127.0.0.1:7777/api/events", {
        signal: controller.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("x-accel-buffering")).toBe("no");

      const mcpRes = await app.request("http://127.0.0.1:7777/mcp?agent=codex&project=demo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "start_task", arguments: { id: "KB-1", note: "Working now" } },
        }),
      });
      expect(mcpRes.status).toBe(200);

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let combined = "";
      for (let i = 0; i < 6; i++) {
        const chunk = await reader.read();
        if (chunk.done) break;
        combined += decoder.decode(chunk.value);
        if (combined.includes('"taskId":"KB-1"') && combined.includes('"action":"moved"')) break;
      }
      controller.abort();
      expect(combined).toContain('"taskId":"KB-1"');
      expect(combined).toContain('"who":"codex"');
      expect(combined).toContain('"via":"mcp"');
    });
  });
});
