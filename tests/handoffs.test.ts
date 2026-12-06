import { describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskManagerDB } from "../src/store/db";
import { HandoffError } from "../src/store/handoffs";
import { createApp } from "../src/server/app";
import type { HandoffState } from "../src/shared/types";

const capability = () => randomBytes(32).toString("base64url");
const handoffRequest = (id: string, expectedRevision: number) => ({ id, expectedRevision, requestId: randomUUID() });

function fixture(pathname = ":memory:") {
  const db = TaskManagerDB.open(pathname, "me");
  db.addProject("Demo");
  const store = db.project("demo");
  for (const agent of ["alpha", "beta", "gamma"]) store.joinAgent(agent);
  const task = store.createTask("me", "ui", {
    title: "Work in progress", assignee: "alpha", column: "doing", checklist: ["Work remaining"],
  });
  return { db, store, task };
}

describe("task handoff storage", () => {
  test.each(["confirm", "resume"] as const)("separate SQLite processes race to %s after observing the same revision", async (stage) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-race-"));
    const filename = path.join(dir, "board.db");
    const { db, store, task } = fixture(filename);
    const gate = path.join(dir, "go");
    const children: ReturnType<typeof Bun.spawn>[] = [];
    try {
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Pending" });
      if (stage === "resume") store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), target: "beta", stopped: true });
      const pendingRevision = store.handoffs.get(task.id).revision;
      const markers = ["one", "two"].map((name) => path.join(dir, name));
      const candidates = stage === "confirm" ? ["beta", "gamma"] : ["beta", "beta"];
      const output = candidates.map((candidate, i) => {
        const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixtures/handoff-race-worker.ts"),
          filename, task.id, candidate, markers[i], gate, stage], { stdout: "pipe", stderr: "inherit" });
        children.push(child);
        return new Response(child.stdout).text();
      });
      const deadline = Date.now() + 8_000;
      while (!markers.every(existsSync) && Date.now() < deadline) await Bun.sleep(10);
      expect(markers.every(existsSync)).toBe(true);
      writeFileSync(gate, "go");
      expect(await Promise.all(children.map((child) => child.exited))).toEqual([0, 0]);
      const outcomes = (await Promise.all(output)).map((text) => JSON.parse(text) as { result: string; target?: string });
      expect(outcomes.map((item) => item.result).sort()).toEqual(["CONFLICT", "ok"]);
      expect(store.task(task.id).assignee).toBe(outcomes.find((item) => item.result === "ok")?.target);
      expect(store.handoffs.get(task.id).revision).toBe(pendingRevision + 1);
      expect(store.handoffs.history(task.id)).toHaveLength(pendingRevision + 1);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await Promise.all(children.map((child) => child.exited));
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  test("a busy database leaves the request reusable and commits once when the lock is released", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-busy-"));
    const filename = path.join(dir, "board.db");
    const { db, store, task } = fixture(filename);
    const writer = TaskManagerDB.open(filename, "me");
    try {
      db.db.exec("PRAGMA busy_timeout=30");
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Pending" });
      const request = { ...handoffRequest(task.id, 1), target: "beta", stopped: true };
      writer.db.exec("BEGIN IMMEDIATE");
      try {
        store.handoffs.confirm("me", request);
        throw new Error("Expected the write lock to block confirmation");
      } catch (err) {
        expect(err).toBeInstanceOf(HandoffError);
        expect((err as HandoffError).code).toBe("RETRYABLE");
      } finally {
        writer.db.exec("ROLLBACK");
      }
      expect(store.handoffs.get(task.id).state).toBe("pending");
      expect(store.handoffs.confirm("me", request).target).toBe("beta");
      expect(store.handoffs.history(task.id)).toHaveLength(2);
    } finally {
      writer.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.each([
    ["todo", "alpha", false],
    ["review", "alpha", false],
    ["done", "alpha", false],
    ["closed", "alpha", false],
    ["doing", "", false],
    ["doing", "me", false],
    ["doing", "", true],
  ] as const)("rejects ineligible tasks (%s, %s, %s)", (column, assignee, human) => {
    const { db, store } = fixture();
    try {
      const task = store.createTask("me", "ui", { title: "Ineligible", column, assignee, human });
      expect(() => store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Not eligible" })).toThrow(HandoffError);
      expect(store.task(task.id).handoff).toBeUndefined();
      expect(store.handoffs.history(task.id)).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  test("keeps related work and protects the execution column against project-wide operations", () => {
    const { db, store, task } = fixture();
    try {
      const child = store.createTask("me", "ui", { parent: task.id, title: "Child", column: "doing", assignee: "alpha" });
      db.addProject("Other");
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(child.id, 0), note: "Child running" });
      expect(() => store.deleteTask("me", "ui", task.id)).toThrow(HandoffError);
      expect(() => db.removeProject("demo")).toThrow(HandoffError);
      expect(() => store.deleteAllTasks("me")).toThrow(HandoffError);
      const columns = store.meta().columns;
      expect(() => store.saveColumns("me", columns.map((c) => c.id === "doing" ? { ...c, role: "review" } : c))).toThrow();
      const renamed = columns.map((c) => c.id === "doing" ? { ...c, name: "Đang thực hiện" } : c);
      store.saveColumns("me", renamed);
      expect(store.meta().columns.find((column) => column.id === "doing")?.name).toBe("Đang thực hiện");
      expect(store.tasks()).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  test("removing the recipient from another project revokes the session and clears assignment", () => {
    const { db, store, task } = fixture();
    try {
      db.addProject("Other");
      const other = db.project("other");
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "B will take over" });
      store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), target: "beta", stopped: true });
      const token = capability();
      store.handoffs.resume("beta", { ...handoffRequest(task.id, 2), token });
      other.saveMembers("me", other.meta().members.filter((member) => member.name !== "beta"));
      expect(store.task(task.id).handoff).toMatchObject({ state: "pending", revision: 4 });
      expect(store.task(task.id).assignee).toBeUndefined();
      expect(() => store.handoffs.checkLease(store.task(task.id), "beta", { token, expectedRevision: 3 })).toThrow(HandoffError);
      expect(store.handoffs.history(task.id).at(-1)?.action).toBe("handoff revoked");
      expect(store.handoffs.confirm("me", { ...handoffRequest(task.id, 4), target: "gamma", stopped: true }).target).toBe("gamma");
    } finally {
      db.close();
    }
  });

  test("an older database can be opened and existing task data persists without enrolling old tasks", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-before-handoff-"));
    const filename = path.join(dir, "board.db");
    const { db, store, task } = fixture(filename);
    store.addComment("me", "ui", { id: task.id, text: "Legacy comment" });
    const before = store.task(task.id);
    db.db.exec("DROP TRIGGER remove_task_handoffs");
    db.db.exec("DROP TABLE task_handoff_requests; DROP TABLE task_handoff_history; DROP TABLE task_handoffs");
    db.close();
    const upgraded = TaskManagerDB.open(filename, "me");
    try {
      const current = upgraded.project("demo");
      expect(current.task(task.id)).toEqual(before);
      expect(current.handoffs.get(task.id)).toEqual({ state: "legacy", revision: 0 });
      current.moveTask("alpha", "mcp", { id: task.id, column: "review" });
      expect(current.task(task.id).column).toBe("review");
    } finally {
      upgraded.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const legal: Record<HandoffState, readonly string[]> = {
    legacy: ["prepare"],
    pending: ["confirm", "cancel", "close"],
    ready: ["confirm", "cancel", "resume", "close"],
    active: ["prepare", "close"],
    inactive: [],
  };
  const transitions = (Object.keys(legal) as (keyof typeof legal)[]).flatMap((state) =>
    (["confirm", "cancel", "resume", "close", "prepare"] as const).map((action) => [state, action] as const),
  );
  test.each(transitions)(
    "matches transition table for %s → %s", (state, action) => {
      const { db, store, task } = fixture();
      try {
        const token = capability();
        if (state !== "legacy") store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Pending" });
        if (["ready", "active", "inactive"].includes(state)) store.handoffs.confirm("me",
          { ...handoffRequest(task.id, 1), target: "alpha", stopped: true });
        if (["active", "inactive"].includes(state)) store.handoffs.resume("alpha", { ...handoffRequest(task.id, 2), token });
        if (state === "inactive") store.handoffs.close("me",
          { ...handoffRequest(task.id, 3), reason: "Closed", stopped: true }, (column) => store.moveHandoffTask(task.id, column));
        const before = store.task(task.id);
        const history = store.handoffs.history(task.id);
        const input = handoffRequest(task.id, history.length);
        const calls = {
          confirm: () => store.handoffs.confirm("me", { ...input, target: "beta", stopped: true }),
          cancel: () => store.handoffs.confirm("me", { ...input, stopped: true }, true),
          resume: () => store.handoffs.resume("alpha", { ...input, token: capability() }),
          close: () => store.handoffs.close("me", { ...input, reason: "Canceled", stopped: true }, (column) =>
            store.moveHandoffTask(task.id, column)),
          prepare: () => store.handoffs.prepare("alpha", "mcp", { ...input, note: "Prepare handoff", token }),
        };
        if (legal[state].includes(action)) {
          const result = calls[action]();
          expect(result.revision).toBe(history.length + 1);
          expect(store.handoffs.history(task.id)).toHaveLength(history.length + 1);
        } else {
          expect(calls[action]).toThrow(HandoffError);
          expect(store.task(task.id)).toEqual(before);
          expect(store.handoffs.history(task.id)).toEqual(history);
        }
        const lease = db.db.query<{ hash: string }, []>("SELECT lease_hash AS hash FROM task_handoffs").get();
        expect(Boolean(lease?.hash)).toBe(store.handoffs.get(task.id).state === "active");
      } finally {
        db.close();
      }
    },
  );

  test("reopen, rotate an agent of the same name and clear all handoff storage when deleting a closed task", () => {
    const { db, store, task } = fixture();
    try {
      store.handoffs.prepare("alpha", "mcp", { ...handoffRequest(task.id, 0), note: "Switch sessions" });
      store.handoffs.confirm("me", { ...handoffRequest(task.id, 1), target: "alpha", stopped: true });
      const token = capability();
      store.handoffs.resume("alpha", { ...handoffRequest(task.id, 2), token });
      store.handoffs.finish("alpha", { ...handoffRequest(task.id, 3), token }, [], () =>
        store.finishHandoffTask("alpha", task.id, "review", "Done"));
      expect(() => store.updateTask("alpha", "mcp", { id: task.id, title: "Old session" })).toThrow(HandoffError);
      store.moveTask("me", "ui", { id: task.id, column: "doing" });
      expect(store.task(task.id).handoff).toMatchObject({ state: "ready", target: "alpha", revision: 5 });
      store.handoffs.close("me", { ...handoffRequest(task.id, 5), reason: "Closed", stopped: true }, (col) => store.moveHandoffTask(task.id, col));
      store.deleteTask("me", "ui", task.id);
      for (const table of ["task_handoffs", "task_handoff_history", "task_handoff_requests"]) {
        expect(db.db.query(`SELECT task_id FROM ${table} WHERE project='demo'`).all()).toEqual([]);
      }
    } finally {
      db.close();
    }
  });

  test("web writes preserve the handoff on validation errors and reject stale confirmation tabs", async () => {
    const { db, store, task } = fixture();
    try {
      const app = createApp(db);
      const endpoint = `http://127.0.0.1:7777/api/p/demo/tasks/${task.id}/handoff`;
      const submit = (data: object) => app.request(endpoint, {
        method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
      });
      const malformed = await app.request(endpoint, {
        method: "POST", body: "{", headers: { "Content-Type": "application/json" },
      });
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toMatchObject({ code: "INVALID_INPUT" });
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
    const second = TaskManagerDB.open(filename, "me");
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
