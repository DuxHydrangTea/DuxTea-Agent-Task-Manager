import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultDatabasePath } from "../src/cli/main";
import { CodeMode } from "../src/code-mode/service";
import { createApp } from "../src/server/app";
import { DATABASE_FILE, LEGACY_BRAND, LEGACY_DATA_DIR, LEGACY_PROJECT_ID, PRODUCT_NAME, PRODUCT_SLUG } from "../src/shared/brand";
import { PLAN_STORAGE_FILES } from "../src/shared/constants";
import { TaskManagerDB } from "../src/store/db";

test("upgrades the existing project, linked plan and Code Mode credential under the new identity", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-upgrade-"));
  const repo = path.join(dir, "checkout");
  const plan = `${LEGACY_DATA_DIR}/plans/kb-1.mdx`;
  const previous = path.join(dir, `${LEGACY_BRAND}.db`);
  let db: TaskManagerDB | undefined;
  try {
    expect(defaultDatabasePath(dir)).toBe(path.join(dir, DATABASE_FILE));
    mkdirSync(path.dirname(path.join(repo, plan)), { recursive: true });
    writeFileSync(path.join(repo, plan), "# Original plan\n");
    db = TaskManagerDB.open(previous, "operator");
    const legacy = db.addProject(LEGACY_PROJECT_ID, repo);
    const other = db.addProject("Another project");
    const store = db.project(legacy.id);
    store.joinAgent("codex");
    store.saveSettings("operator", { ...store.meta().settings, planStorage: PLAN_STORAGE_FILES });
    const task = store.createTask("operator", "ui", { title: "Original task" });
    store.setPlan("operator", "ui", { id: task.id, path: plan });
    const codeMode = new CodeMode(db);
    codeMode.setSettings(legacy.id, true);
    const { token } = codeMode.issue(legacy.id, "codex", ["read"], 10);
    db.close();
    db = undefined;

    expect(defaultDatabasePath(dir)).toBe(previous);
    db = TaskManagerDB.open(defaultDatabasePath(dir), "operator");
    db.migrateProductProject(repo);
    db.migrateProductProject(repo);
    expect(db.projects()).toHaveLength(2);
    expect(db.addProject(PRODUCT_NAME, repo)).toMatchObject({ id: PRODUCT_SLUG, name: PRODUCT_NAME });
    expect(db.project(other.id).tasks()).toHaveLength(0);
    const upgraded = db.project(PRODUCT_SLUG);
    expect(upgraded.task(task.id)).toMatchObject({ title: "Original task", planPath: plan, plan: "# Original plan" });
    expect(db.project(LEGACY_PROJECT_ID).projectID()).toBe(PRODUCT_SLUG);
    expect(upgraded.createTask("operator", "ui", { title: "Next task" }).id).toBe("KB-2");

    const app = createApp(db);
    const catalog = await app.request(`http://localhost/api/p/${LEGACY_PROJECT_ID}/code-mode/capabilities?name=${LEGACY_BRAND}.board`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(catalog.status).toBe(200);
    expect(await catalog.json()).toMatchObject({ items: [{ name: "duxtea.board.overview" }] });
    const run = await app.request(`http://localhost/api/p/${PRODUCT_SLUG}/code-mode/runs`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        requestId: crypto.randomUUID(), mode: "read", sdkVersion: "1",
        code: `() => [duxtea.board.overview().project.id, ${LEGACY_BRAND}.tasks.get({ id: "${task.id}" }).title]`,
      }),
    });
    expect(run.status).toBe(200);
    expect(await run.json()).toMatchObject({ status: "succeeded", result: [PRODUCT_SLUG, "Original task"] });
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
