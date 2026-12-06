import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";
import { CodeMode } from "../src/code-mode/service";

test("Code Mode pairs once, scopes reads by credential, and replays only identical requests", async () => {
  const db = TaskManagerDB.open(":memory:", "operator");
  try {
    const project = db.addProject("Alpha", "");
    const other = db.addProject("Beta", "");
    const store = db.project(project.id);
    store.joinAgent("codex");
    store.createTask("operator", "ui", { title: "Public" });
    store.createTask("operator", "ui", { title: "Private", human: true });
    const app = createApp(db, { pairingCode: "one-time" });
    const route = `/api/p/${project.id}/code-mode`;
    const request = (url: string, value?: unknown, token?: string, origin = "http://localhost") =>
      app.request(`http://localhost${url}`, {
        method: value === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", origin, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: value === undefined ? undefined : JSON.stringify(value),
      });
    expect((await request(`${route}/pair`, { code: "one-time" }, undefined, "http://example.test")).status).toBe(403);
    const pair = await request(`${route}/pair`, { code: "one-time" });
    expect(pair.status).toBe(200);
    const operator = (await pair.json()).token;
    expect((await request(`${route}/pair`, { code: "one-time" })).status).toBe(401);
    expect((await request(`${route}/settings`, { enabled: true }, operator)).status).toBe(200);
    const issued = await request(`${route}/credentials`, { agent: "codex", scopes: ["read"], ttlMinutes: 10 }, operator);
    expect(issued.status).toBe(201);
    const { token, id } = await issued.json();
    expect((await request(`/api/p/${other.id}/code-mode/capabilities`, undefined, token)).status).toBe(403);
    const catalog = await request(`${route}/capabilities?name=tasks&limit=1`, undefined, token);
    expect(await catalog.json()).toMatchObject({ sdkVersion: "1", items: [{ name: "duxtea.tasks.list" }], nextOffset: 1 });
    const payload = { requestId: randomUUID(), sdkVersion: "1", mode: "read", code: "() => duxtea.tasks.list()" };
    const first = await request(`${route}/runs`, payload, token);
    expect(first.status).toBe(200);
    const run = await first.json();
    expect(run).toMatchObject({ status: "succeeded", result: { items: [{ title: "Public" }] }, calls: 1 });
    expect(await (await request(`${route}/runs`, payload, token)).json()).toEqual(run);
    expect((await request(`${route}/runs`, { ...payload, code: "() => 1" }, token)).status).toBe(409);
    const mcp = await app.request("http://localhost/mcp/code", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json",
        accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(mcp.status).toBe(200);
    expect(await mcp.json()).toMatchObject({ result: { tools: [{ name: "list_capabilities" }, { name: "run_code" }] } });
    expect((await request(`${route}/credentials/${id}/revoke`, {}, operator)).status).toBe(200);
    expect((await request(`${route}/runs/${run.runId}`, undefined, token)).status).toBe(401);
  } finally {
    db.close();
  }
});

test("Code Mode releases its active slot after cancellation and invalidates credentials across project deletion", async () => {
  const db = TaskManagerDB.open(":memory:", "operator");
  try {
    const project = db.addProject("Run recovery");
    db.addProject("Keep");
    db.project(project.id).joinAgent("codex");
    const service = new CodeMode(db);
    service.setSettings(project.id, true);
    const { id, token } = service.issue(project.id, "codex", ["read"], 10);
    const credential = service.check(id, project.id, "read");
    const input = { requestId: randomUUID(), mode: "read", sdkVersion: "1", code: "() => { for (;;) {} }" };
    const active = service.run(credential, input);
    const accepted = await service.run(credential, input);
    expect(accepted.status).toBe("running");
    await expect(service.run(credential, { ...input, requestId: randomUUID() })).rejects
      .toMatchObject({ code: "LIMIT_EXCEEDED" });
    service.cancel(accepted.runId, credential);
    expect((await active).status).toBe("canceled");
    const next = await service.run(credential, { ...input, requestId: randomUUID(), code: "() => 4" });
    expect(next).toMatchObject({ status: "succeeded", result: 4 });

    db.db.query("UPDATE code_mode_runs SET state='running' WHERE id=?").run(accepted.runId);
    const recovered = new CodeMode(db);
    expect(recovered.get(accepted.runId, project.id)).toMatchObject({ status: "failed", error: { code: "RUNNER_UNAVAILABLE" } });
    expect(recovered.get(next.runId, project.id)).toEqual(next);

    db.db.query("UPDATE code_mode_credentials SET expires=0 WHERE id=?").run(id);
    expect(() => recovered.check(id, project.id)).toThrow("Credential expired or revoked");
    const remaining = recovered.issue(project.id, "codex", ["read"], 10);
    db.removeProject(project.id);
    const recreated = db.addProject("Run recovery");
    expect(recreated.id).toBe(project.id);
    recovered.setSettings(recreated.id, true);
    for (const value of [token, remaining.token]) {
      const request = new Request("http://localhost/mcp/code", { headers: { authorization: `Bearer ${value}` } });
      expect(() => recovered.authorize(request)).toThrow("A Code Mode credential is required");
    }
  } finally { db.close(); }
});

test("Code Mode cancels a queued run and starts the next one when a slot opens", async () => {
  const db = TaskManagerDB.open(":memory:", "operator");
  try {
    const project = db.addProject("Queue");
    const service = new CodeMode(db);
    service.setSettings(project.id, true);
    const agents = ["first", "second", "third", "fourth"].map((agent) => {
      db.project(project.id).joinAgent(agent);
      const { id } = service.issue(project.id, agent, ["read"], 5);
      return service.check(id, project.id);
    });
    const [first, second, third, fourth] = agents;
    const input = (code: string) => ({ requestId: randomUUID(), sdkVersion: "1", mode: "read", code });
    const long = input("() => { for (;;) {} }");
    const running = [service.run(first, long), service.run(second, long)];
    const canceled = await service.run(third, input("() => 3"));
    const accepted = await service.run(fourth, input("() => 4"));
    expect(canceled.status).toBe("queued");
    expect(accepted.status).toBe("queued");
    expect(service.cancel(canceled.runId, third).status).toBe("canceled");
    const started = await service.run(first, long);
    service.cancel(started.runId, first);
    await Promise.all(running);
    const timeout = Date.now() + 2000;
    let status = service.get(accepted.runId, project.id);
    while (status.status === "queued" || status.status === "running") {
      if (Date.now() >= timeout) break;
      await Bun.sleep(25);
      status = service.get(accepted.runId, project.id);
    }
    expect(status).toMatchObject({ status: "succeeded", result: 4 });
    expect(service.get(canceled.runId, project.id).status).toBe("canceled");
  } finally { db.close(); }
});
