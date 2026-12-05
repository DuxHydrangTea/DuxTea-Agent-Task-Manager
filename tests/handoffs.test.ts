import { describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { KanbanDB } from "../src/store/db";
import { HandoffError } from "../src/store/handoffs";
import { createApp } from "../src/server/app";

export const capability = () => randomBytes(32).toString("base64url");
export const handoffRequest = (id: string, expectedRevision: number) => ({ id, expectedRevision, requestId: randomUUID() });

function fixture(pathname = ":memory:") {
  const db = KanbanDB.open(pathname, "me");
  db.addProject("Demo");
  const store = db.project("demo");
  for (const agent of ["alpha", "beta", "gamma"]) store.joinAgent(agent);
  const task = store.createTask("me", "ui", {
    title: "Work in progress", assignee: "alpha", column: "doing", checklist: ["Work remaining"],
  });
  return { db, store, task };
}

describe("task handoff storage", () => {
  test("web writes preserve the handoff on validation errors and reject stale confirmation tabs", async () => {
    const { db, store, task } = fixture();
    try {
      const app = createApp(db);
      const endpoint = `http://127.0.0.1:7777/api/p/demo/tasks/${task.id}/handoff`;
      const submit = (data: object) => app.request(endpoint, {
        method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
      });
      expect((await submit({ action: "recover", ...handoffRequest(task.id, 0), note: "Agent stopped responding" })).status).toBe(200);
      const revision = 1;
      const first = { action: "confirm", ...handoffRequest(task.id, revision), target: "beta" };
      expect((await submit({ ...first, stopped: false })).status).toBe(400);
      expect((await submit({ ...first, stopped: true })).status).toBe(200);
      const stale = await submit({ action: "confirm", ...handoffRequest(task.id, revision), target: "gamma", stopped: true });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "CONFLICT", current: { target: "beta", revision: 2 } });
      const detail = await app.request(endpoint);
      expect(detail.headers.get("Cache-Control")).toBe("no-store");
      expect(await detail.json()).toMatchObject({
        handoff: { state: "ready", target: "beta", snapshot: { source: "coordinator" } },
        history: [{ by: "me", action: "handoff opened" }, { by: "me", action: "handoff confirmed" }],
        git: { mode: "board_only" },
      });
      expect((await app.request(endpoint.replace(task.id, "KB-999"))).status).toBe(404);
      expect((await submit({ action: "close", ...handoffRequest(task.id, 2), reason: "Canceled work", stopped: true })).status).toBe(200);
      expect(store.task(task.id).handoff?.state).toBe("inactive");
      expect(store.task(task.id).column).toBe("closed");
    } finally {
      db.close();
    }
  });

  test("prepare, confirm, resume, handoff again, stale tokens and replay", () => {
    const { db, store, task } = fixture();
    try {
      const events: string[] = [];
      db.notify = (_project, event) => events.push(event.action);
      const opening = { ...handoffRequest(task.id, 0), note: "Việc còn lại", target: "beta" };
      const pending = store.handoffs.prepare("alpha", "mcp", opening);
      expect(pending).toMatchObject({ revision: 1, state: "pending", snapshot: { remaining: ["Work remaining"] } });
      expect(store.task(task.id).assignee).toBe("alpha");
      expect(store.handoffs.prepare("alpha", "mcp", opening)).toEqual(JSON.parse(JSON.stringify(pending)));
      expect(() => store.handoffs.prepare("alpha", "mcp", { ...opening, note: "Changed" })).toThrow(HandoffError);

      expect(() => store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), target: "beta", stopped: false })).toThrow(HandoffError);
      const ready = store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), target: "beta", stopped: true });
      expect(ready).toMatchObject({ state: "ready", revision: 2, target: "beta" });
      expect(store.task(task.id)).toMatchObject({ assignee: "beta", column: "doing" });

      const acquire = { ...handoffRequest(task.id, 2), token: capability() };
      expect(() => store.handoffs.resume("gamma", acquire)).toThrow(HandoffError);
      const active = store.handoffs.resume("beta", acquire);
      expect(active).toMatchObject({ state: "active", revision: 3 });
      expect(JSON.stringify(store.handoffs.history(task.id))).not.toContain(acquire.token);
      expect(() => store.handoffs.checkLease(store.task(task.id), "beta", { token: capability(), expectedRevision: 3 })).toThrow(HandoffError);
      expect(store.handoffs.resume("beta", acquire)).toEqual(JSON.parse(JSON.stringify(active)));
      store.handoffs.prepare("beta", "mcp", { ...handoffRequest(task.id, 3), token: acquire.token, note: "Stopped again" });
      expect(() => store.handoffs.resume("beta", acquire)).toThrow(HandoffError);
      expect(() => store.handoffs.checkLease(store.task(task.id), "beta", { token: acquire.token, expectedRevision: 3 })).toThrow(HandoffError);
      expect(events).toEqual(["handoff opened", "handoff confirmed", "handoff resumed", "handoff opened"]);
    } finally {
      db.close();
    }
  });

  test("recovery, cancel, validation and changed recipient", () => {
    const { db, store, task } = fixture();
    try {
      for (const note of [" ", "😀".repeat(4001)]) {
        expect(() => store.handoffs.prepare("me", "ui", { ...handoffRequest(task.id, 0), note })).toThrow(HandoffError);
      }
      expect(() => store.handoffs.prepare("gamma", "mcp", { ...handoffRequest(task.id, 0), note: "Wrong agent" })).toThrow(HandoffError);
      const opened = store.handoffs.prepare("me", "ui", { ...handoffRequest(task.id, 0), note: "😀".repeat(4000) });
      expect(opened.snapshot?.source).toBe("coordinator");
      store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), stopped: true, target: "beta" });
      store.handoffs.confirm("me", { ...handoffRequest(task.id, 2), stopped: true, target: "gamma" });
      expect(() => store.handoffs.resume("beta", { ...handoffRequest(task.id, 3), token: capability() })).toThrow(HandoffError);
      const canceled = store.handoffs.confirm("me", { ...handoffRequest(task.id, 3), stopped: true }, true);
      expect(canceled).toMatchObject({ state: "ready", target: "alpha", revision: 4 });
      expect(store.task(task.id).assignee).toBe("alpha");
    } finally {
      db.close();
    }
  });

  test("rolls back assignment, history, requests and events on an injected failure", () => {
    const { db, store, task } = fixture();
    try {
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Pending" });
      const input = { ...handoffRequest(task.id, 1), target: "beta", stopped: true };
      const notify: string[] = [];
      db.notify = (_project, event) => notify.push(event.action);
      db.db.exec(`CREATE TRIGGER fail_handoff BEFORE INSERT ON task_handoff_history
        BEGIN SELECT RAISE(ABORT,'probe'); END`);
      expect(() => store.handoffs.confirm("me", input)).toThrow(/probe/);
      expect(store.task(task.id).assignee).toBe("alpha");
      expect(store.handoffs.history(task.id)).toHaveLength(1);
      expect(notify).toHaveLength(0);
      db.db.exec("DROP TRIGGER fail_handoff");
      store.handoffs.confirm("me", input);
      expect(notify).toEqual(["handoff confirmed"]);
    } finally {
      db.close();
    }
  });

  test("two handles see the same revision and reuse a request after restart", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-handoff-"));
    const filename = path.join(dir, "board.db");
    const { db, store, task } = fixture(filename);
    const second = KanbanDB.open(filename, "me");
    try {
      const remote = second.project("demo");
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Pending" });
      const stale = handoffRequest(task.id, remote.handoffs.get(task.id).revision);
      const winning = { ...handoffRequest(task.id, 1), stopped: true, target: "beta" };
      store.handoffs.confirm("me", winning);
      expect(() => remote.handoffs.confirm("me", { ...stale, stopped: true, target: "gamma" })).toThrow(HandoffError);
      expect(remote.handoffs.confirm("me", winning)).toMatchObject({ state: "ready", target: "beta" });
      expect(remote.handoffs.history(task.id)).toHaveLength(2);
    } finally {
      second.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
