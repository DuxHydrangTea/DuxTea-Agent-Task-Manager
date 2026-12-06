import { expect, test } from "bun:test";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";
import { randomUUID, secret } from "../src/code-mode/common";
import { CodeMode } from "../src/code-mode/service";

test("Code Mode lifecycle uses operator confirmation and the existing handoff lease", async () => {
  const db = TaskManagerDB.open(":memory:", "operator");
  try {
    const project = db.addProject("Lifecycle", "");
    const store = db.project(project.id);
    store.joinAgent("alpha");
    store.joinAgent("beta");
    const task = store.createTask("operator", "ui", { title: "Handoff" });
    const app = createApp(db);
    const service = new CodeMode(db);
    service.setSettings(project.id, true);
    const alpha = service.issue(project.id, "alpha", ["read", "lifecycle"], 10).token;
    const beta = service.issue(project.id, "beta", ["lifecycle"], 10).token;
    const read = service.issue(project.id, "alpha", ["read"], 10).token;
    const command = (input: object, token = alpha) => app.request(`/api/p/${project.id}/code-mode/lifecycle`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ id: task.id, requestId: randomUUID(), ...input }),
    });
    expect((await command({ action: "start" }, read)).status).toBe(403);
    const start = { action: "start", requestId: randomUUID(), note: "Starting" };
    const first = await (await command(start)).json();
    expect(first).toMatchObject({ column: "doing", assignee: "alpha" });
    expect(await (await command(start)).json()).toEqual(first);
    expect(store.task(task.id).comments).toHaveLength(1);
    expect((await command({ ...start, note: "Changed" })).status).toBe(409);

    const pending = await (await command({ action: "prepareHandoff", expectedRevision: 0, note: "Continue work" })).json();
    expect(pending).toMatchObject({ state: "pending", revision: 1 });
    const token = secret();
    expect((await command({ action: "resume", expectedRevision: 1, token }, beta)).status).toBe(409);
    store.handoffs.confirm("operator", { id: task.id, expectedRevision: 1, requestId: randomUUID(), target: "beta", stopped: true });
    const resume = { action: "resume", expectedRevision: 2, token, requestId: randomUUID() };
    const active = await (await command(resume, beta)).json();
    expect(active).toMatchObject({ state: "active", revision: 3 });
    expect(JSON.stringify(active)).not.toContain(token);
    expect((await command({ action: "finish", summary: "Complete" }, beta)).status).toBe(400);
    const finish = { action: "finish", summary: "Complete", requestId: randomUUID(),
      leases: [{ id: task.id, expectedRevision: 3, token }], commitMessage: "Finish task" };
    const finished = await (await command(finish, beta)).json();
    expect(finished).toMatchObject({ column: "review", commitMessage: "Finish task", handoff: { state: "inactive" } });
    expect(await (await command(finish, beta)).json()).toEqual(finished);
    expect((await command(resume, beta)).status).toBe(409);
    expect(JSON.stringify(db.db.query("SELECT * FROM code_mode_lifecycle").all())).not.toContain(token);
  } finally { db.close(); }
});
