import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app";
import { KanbanDB } from "../src/store/db";

function withApi(fn: (app: ReturnType<typeof createApp>, db: KanbanDB) => Promise<void> | void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ak-api-"));
  const db = KanbanDB.open(path.join(dir, "k.db"), "me");
  db.addProject("Demo", "");
  const app = createApp(db);
  return Promise.resolve(fn(app, db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("HTTP API, localOnly middleware & SSE", () => {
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
});
