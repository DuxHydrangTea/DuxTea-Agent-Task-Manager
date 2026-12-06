import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskManagerDB } from "../src/store/db";

describe("subtasks", () => {
  test("enforces one-level subtasks, re-parenting, and cascade deletion", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-sub-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("Sub", "");
      const s = db.project(p.id);

      const parent = s.createTask("me", "ui", { title: "parent" });
      const other = s.createTask("me", "ui", { title: "other" });
      const child = s.createTask("me", "ui", { title: "child", parent: parent.id });
      expect(child.parent).toBe(parent.id);
      expect(s.task(child.id).parent).toBe(parent.id);

      // one level: no grandchildren, no parent becoming child, no self, missing parent fails
      expect(() =>
        s.createTask("me", "ui", { title: "grandchild", parent: child.id })
      ).toThrow(/one level/);
      expect(() =>
        s.updateTask("me", "ui", { id: parent.id, parent: other.id })
      ).toThrow(/sub-task\(s\)/);
      expect(() =>
        s.updateTask("me", "ui", { id: other.id, parent: other.id })
      ).toThrow();
      expect(() =>
        s.createTask("me", "ui", { title: "x", parent: "KB-999" })
      ).toThrow(/not found/);

      // re-parent and un-parent
      expect(s.updateTask("me", "ui", { id: child.id, parent: other.id }).parent).toBe(
        other.id
      );
      expect(s.updateTask("me", "ui", { id: child.id, parent: "" }).parent).toBeUndefined();
      s.updateTask("me", "ui", { id: child.id, parent: parent.id });

      // deleting a parent deletes its sub-tasks
      s.deleteTask("me", "ui", parent.id);
      expect(() => s.task(child.id)).toThrow();
      expect(s.task(other.id).title).toBe("other");

      // import keeps parents and validates 1-level depth
      const kid = s.createTask("me", "ui", { title: "kid", parent: other.id });
      const board = s.board();
      s.importBoard("me", board);
      expect(s.task(kid.id).parent).toBe(other.id);

      const bad = s.board();
      for (const t of bad.tasks) {
        if (t.id === other.id) t.parent = kid.id;
      }
      expect(() => s.importBoard("me", bad)).toThrow(/one level/);
      expect(s.task(kid.id).parent).toBe(other.id);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("migrates legacy tasks table missing parent column", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-sub-mig-"));
    const dbPath = path.join(dir, "old.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`CREATE TABLE tasks (project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
      col TEXT NOT NULL, priority TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
      labels TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]', pos REAL NOT NULL, created INTEGER NOT NULL,
      updated INTEGER NOT NULL, link TEXT NOT NULL DEFAULT '', human INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project, id))`);
    raw.close();

    const db = TaskManagerDB.open(dbPath, "me");
    try {
      const p = db.addProject("Old", "");
      const s = db.project(p.id);
      const a = s.createTask("me", "ui", { title: "a" });
      const b = s.createTask("me", "ui", { title: "b", parent: a.id });
      expect(b.parent).toBe(a.id);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
