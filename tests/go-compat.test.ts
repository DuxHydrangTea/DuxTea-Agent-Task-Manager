import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROLE_DONE } from "../src/shared/constants";
import { TaskManagerDB } from "../src/store/db";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kaban-go-compat-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Go SQLite database compatibility", () => {
  test("migrates legacy pre-migration Go schema cleanly and preserves all records", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "legacy-go.db");

    // Create a legacy pre-migration Go tasks.db (no columns.role, no tasks.parent/plan*, no comments anchor cols)
    const raw = new Database(dbPath, { create: true });
    try {
      raw.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
        CREATE TABLE columns (project TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL,
          wip INTEGER NOT NULL DEFAULT 0, pos INTEGER NOT NULL, PRIMARY KEY (project, id));
        CREATE TABLE members (name TEXT PRIMARY KEY, color TEXT NOT NULL, agent INTEGER NOT NULL DEFAULT 0,
          pos INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT '');
        CREATE TABLE labels (project TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (project, name));
        CREATE TABLE tasks (project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
          col TEXT NOT NULL, priority TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
          labels TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]', pos REAL NOT NULL, created INTEGER NOT NULL,
          updated INTEGER NOT NULL, link TEXT NOT NULL DEFAULT '', human INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (project, id));
        CREATE TABLE comments (id INTEGER PRIMARY KEY, project TEXT NOT NULL, task_id TEXT NOT NULL, who TEXT NOT NULL,
          text TEXT NOT NULL, t INTEGER NOT NULL);
        CREATE TABLE events (id INTEGER PRIMARY KEY, project TEXT NOT NULL, t INTEGER NOT NULL, who TEXT NOT NULL,
          via TEXT NOT NULL, action TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
      `);

      const now = 1700000000000;
      raw.query(`INSERT INTO projects VALUES (?,?,?,?)`).run("demo", "Demo Go App", "", now);
      raw.query(`INSERT INTO meta VALUES (?,?)`).run("seq:demo", "1");
      raw.query(`INSERT INTO meta VALUES (?,?)`).run(
        "settings:demo",
        JSON.stringify({ prefix: "DG", defaultCol: "todo", defaultAssignee: "", archiveDays: 0, perms: {} })
      );

      raw.query(`INSERT INTO columns VALUES (?,?,?,?,?,?)`).run("demo", "todo", "To Do", "#5c6370", 0, 0);
      raw.query(`INSERT INTO columns VALUES (?,?,?,?,?,?)`).run("demo", "doing", "Doing", "#e5c07b", 2, 1);
      raw.query(`INSERT INTO columns VALUES (?,?,?,?,?,?)`).run("demo", "done", "Done", "#98c379", 0, 2);

      raw.query(`INSERT INTO members VALUES (?,?,?,?,?)`).run("alice", "#c678dd", 0, 0, "");
      raw.query(`INSERT INTO members VALUES (?,?,?,?,?)`).run("claude", "#d97757", 1, 1, "");

      raw.query(`INSERT INTO labels VALUES (?,?,?,?)`).run("demo", "bug", "#e06c75", 0);

      raw.query(`INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        "demo",
        "DG-1",
        "Legacy Go task",
        "Migrated from Go SQLite",
        "doing",
        "high",
        "claude",
        "2026-06-01",
        JSON.stringify(["bug"]),
        JSON.stringify([{ text: "Verify migration", done: true }]),
        1,
        now,
        now,
        "https://example.com/1",
        0
      );

      raw.query(`INSERT INTO comments VALUES (?,?,?,?,?,?)`).run(
        1,
        "demo",
        "DG-1",
        "alice",
        "Legacy Go comment",
        now + 1000
      );
      raw.query(`INSERT INTO events VALUES (?,?,?,?,?,?,?,?)`).run(
        1,
        "demo",
        now,
        "alice",
        "ui",
        "created task",
        "DG-1",
        "Legacy Go task"
      );
    } finally {
      raw.close();
    }

    // Open with Bun TaskManagerDB -> runs all migrations cleanly
    const db = TaskManagerDB.open(dbPath, "alice");
    try {
      const projs = db.projects();
      expect(projs.map((p) => p.id)).toEqual(["demo"]);

      const store = db.project("demo");
      const board = store.board();

      // Column roles migrated automatically (done -> role: "done")
      const doneCol = board.columns.find((c) => c.id === "done");
      expect(doneCol?.role).toBe(ROLE_DONE);

      // Existing task, labels, checklist, comment, settings intact
      expect(board.settings.prefix).toBe("DG");
      expect(board.tasks).toHaveLength(1);
      const t1 = board.tasks[0];
      expect(t1.id).toBe("DG-1");
      expect(t1.title).toBe("Legacy Go task");
      expect(t1.labels).toEqual(["bug"]);
      expect(t1.checklist).toEqual([{ text: "Verify migration", done: true }]);
      expect(t1.comments).toHaveLength(1);
      expect(t1.comments[0].text).toBe("Legacy Go comment");

      // New features work cleanly on migrated DB: subtask, plan, passage comment, search
      const sub = store.createTask("alice", "ui", {
        title: "Migrated subtask",
        parent: "DG-1",
      });
      expect(sub.id).toBe("DG-2");
      expect(sub.parent).toBe("DG-1");

      const withPlan = store.setPlan("claude", "mcp", {
        id: "DG-1",
        body: "# Plan\n\nStep 1: Verify compatibility",
        status: "awaiting",
      });
      expect(withPlan.planVersion).toBe(1);
      expect(withPlan.planStatus).toBe("awaiting");

      const comment = store.addComment("alice", "ui", {
        id: "DG-1",
        text: "Looks good",
        anchor: {
          quote: "Verify compatibility",
          section: "Plan",
          planVersion: 1,
        },
      });
      expect(comment.quote).toBe("Verify compatibility");
      expect(comment.planVersion).toBe(1);

      const hits = db.search("Legacy", 10);
      expect(hits.some((h) => h.id === "DG-1")).toBe(true);
    } finally {
      db.close();
    }
  });
});
