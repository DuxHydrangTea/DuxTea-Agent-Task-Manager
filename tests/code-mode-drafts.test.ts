import { expect, test } from "bun:test";
import { TaskManagerDB } from "../src/store/db";
import { CodeMode } from "../src/code-mode/service";
import { randomUUID } from "../src/code-mode/common";

test("draft proposals are inert until approved, audited, replayable, and invalidated by edits", async () => {
  const db = TaskManagerDB.open(":memory:", "operator");
  try {
    const service = new CodeMode(db);
    const project = db.addProject("Draft", "");
    const store = db.project(project.id);
    store.joinAgent("codex");
    const existing = store.createTask("operator", "ui", { title: "Original" });
    service.setSettings(project.id, true);
    const { id } = service.issue(project.id, "codex", ["read", "draft"], 10);
    const credential = service.check(id, project.id);
    const run = (code: string) => service.run(credential, { mode: "draft", sdkVersion: "1", code, requestId: randomUUID() });
    const proposal = await run(`() => {
      duxtea.draft.patchTask({ id: "${existing.id}", title: "Changed" });
      duxtea.draft.createTask({ title: "New" });
      return "Two operations";
    }`);
    expect(proposal).toMatchObject({ status: "succeeded", result: "Two operations" });
    expect(typeof proposal.proposalId).toBe("string");
    expect(store.tasks().map((task) => task.title)).toEqual(["Original"]);
    expect(service.drafts.list(project.id)[0]).toMatchObject({ operations: [{ before: { title: "Original" } }, { before: null }] });
    const input = { requestId: randomUUID(), version: 1, decision: "approve" as const };
    const decide = (proposalId: string, request = input) => service.drafts.decide(project.id, proposalId, "operator", request,
      (id) => service.check(id, project.id, "draft"));
    const outcome = decide(proposal.proposalId!);
    expect(outcome).toMatchObject({ status: "applied", operator: "operator" });
    expect(decide(proposal.proposalId!)).toEqual(outcome);
    expect(store.tasks().map((task) => task.title)).toEqual(["Changed", "New"]);
    expect(store.events(10)).toContainEqual(expect.objectContaining({ action: "code_mode_applied", who: "operator", taskId: existing.id }));

    const stale = await run(`() => duxtea.draft.addComment({ id: "${existing.id}", text: "Stale" })`);
    store.updateTask("operator", "ui", { id: existing.id, description: "Edited outside the proposal" });
    expect(() => decide(stale.proposalId!, { ...input, requestId: randomUUID() })).toThrow("Board changed");
    expect(service.drafts.list(project.id)[0]?.status).toBe("stale");
    expect(store.task(existing.id).comments).toEqual([]);

    const invalid = await run(`() => {
      duxtea.draft.createTask({ title: "Do not create" });
      try { duxtea.draft.patchTask({ id: "${existing.id}", assignee: "unknown" }); } catch {}
      return null;
    }`);
    expect(invalid).toMatchObject({ status: "failed", error: { code: "INVALID_REQUEST" } });
    expect(invalid.proposalId).toBeUndefined();
    expect(store.tasks()).toHaveLength(2);

    const rollback = await run(`() => {
      duxtea.draft.patchTask({ id: "${existing.id}", title: "Rolled back" });
      duxtea.draft.createTask({ title: "Fail on insert" });
      return null;
    }`);
    expect(rollback.status).toBe("succeeded");
    db.db.exec(`CREATE TRIGGER test_fail_create BEFORE INSERT ON tasks BEGIN
      SELECT RAISE(ABORT, 'injected failure');
    END`);
    expect(() => decide(rollback.proposalId!, { ...input, requestId: randomUUID() })).toThrow("No proposal changes were applied");
    expect(store.task(existing.id).title).toBe("Changed");
    expect(store.tasks()).toHaveLength(2);
    expect(service.drafts.list(project.id)[0]?.status).toBe("pending");
  } finally { db.close(); }
});
