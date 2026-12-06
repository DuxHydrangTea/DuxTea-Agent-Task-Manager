import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskManagerDB } from "../src/store/db";

function withTempDb(fn: (db: TaskManagerDB) => void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ak-store-"));
  const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
  try {
    fn(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("store core", () => {
  test("project lifecycle, task CRUD, reorder, labels, human-only, and isolation", () => {
    withTempDb((db) => {
      const p = db.addProject("Demo App", "/tmp/demo");
      expect(p.id).toBe("demo-app");

      const again = db.addProject("other name", "/tmp/demo");
      expect(again.id).toBe(p.id);

      db.renameProject(p.id, "  Renamed App ");
      const projs = db.projects();
      expect(projs[0].id).toBe(p.id);
      expect(projs[0].name).toBe("Renamed App");

      expect(() => db.renameProject(p.id, " ")).toThrow();
      expect(() => db.renameProject("nope", "x")).toThrow();

      const s = db.project(p.id);
      const other = db.addProject("Other", "");
      const os2 = db.project(other.id);

      const a = s.createTask("me", "ui", {
        title: "A",
        labels: ["bug"],
        checklist: ["x", " "],
      });
      expect(a.id).toBe("KB-1");
      expect(a.column).toBe("todo");
      expect(a.priority).toBe("medium");
      expect(a.checklist.length).toBe(1);

      const b = s.createTask("me", "ui", { title: "B" });

      // validation errors list valid values
      expect(() =>
        s.createTask("claude", "mcp", { title: "C", labels: ["nope"] })
      ).toThrow(/valid: bug/);
      expect(() =>
        s.moveTask("me", "ui", { id: a.id, column: "zzz" })
      ).toThrow(/todo/);

      // reorder: move B before A
      s.moveTask("me", "ui", { id: b.id, column: "todo", before: a.id });
      const board = s.board();
      expect(board.tasks[0].id).toBe(b.id);

      // rename label rewrites tasks; deleting a label strips it
      s.renameLabel("me", { from: "bug", to: "defect" });
      expect(s.task(a.id).labels[0]).toBe("defect");

      s.saveLabels("me", [{ name: "docs", color: "#fff", tasks: 0 }]);
      expect(s.task(a.id).labels.length).toBe(0);

      // non-empty column can't be removed
      expect(() =>
        s.saveColumns("me", [{ id: "done", name: "Done", color: "#98c379", role: "done" }])
      ).toThrow();

      // ids never repeat after delete
      s.deleteTask("me", "ui", b.id);
      const c = s.createTask("me", "ui", { title: "C" });
      expect(c.id).toBe("KB-3");

      // human-only unassigns agent and blocks subsequent agent assignment
      const agentT = s.createTask("me", "ui", { title: "H", assignee: "claude" });
      const gotHuman = s.updateTask("me", "ui", { id: agentT.id, human: true });
      expect(gotHuman.human).toBe(true);
      expect(gotHuman.assignee).toBeUndefined();

      expect(() =>
        s.updateTask("me", "ui", { id: agentT.id, assignee: "claude" })
      ).toThrow();
      expect(() =>
        s.updateTask("me", "ui", { id: agentT.id, link: "javascript:alert(1)" })
      ).toThrow();

      // import validation rolls back atomically on bad link
      const badBoard = s.board();
      badBoard.tasks[0].link = "javascript:alert(1)";
      expect(() => s.importBoard("me", badBoard)).toThrow();
      const after = s.board();
      expect(after.tasks.length).toBe(badBoard.tasks.length);
      expect(after.tasks[0].link).not.toBe("javascript:alert(1)");

      // project isolation
      const o1 = os2.createTask("me", "ui", { title: "other 1" });
      expect(o1.id).toBe("KB-1");
      expect(s.task("KB-1").title).toBe("A");

      // counts and meta agree with board
      s.updateTask("me", "ui", { id: a.id, labels: ["docs"] });
      s.moveTask("me", "ui", { id: "KB-3", column: "done" });
      const full = s.board();
      const meta = s.meta();
      expect(meta.tasks.length).toBe(0);
      expect(meta.labels).toEqual(full.labels);
      expect(meta.labels[0].tasks).toBe(1);
      expect(meta.columns).toEqual(full.columns);
      expect(s.counts()).toEqual({ open: 2, total: 3 });

      // cross-project search and filter operators
      expect(db.search("other", 10).map((h) => h.project)).toEqual([other.id]);
      expect(db.search("label:defect", 10).length).toBe(0);
      const humanHits = db.search("is:human", 10);
      expect(humanHits.length).toBe(1);
      expect(humanHits[0].human).toBe(true);

      s.addComment("claude", "mcp", { id: a.id, text: "hi" });
      const commentHits = db.search("is:open hi", 10);
      expect(commentHits.length).toBe(1);
      expect(commentHits[0].id).toBe(a.id);
      expect(commentHits[0].where).toBe("comment by claude");
      expect(commentHits[0].snippet).toBe("hi");

      const doneHits = db.search("project:demo is:done", 10);
      expect(doneHits.length).toBe(1);
      expect(doneHits[0].id).toBe("KB-3");
      expect(doneHits[0].columnName).toBe("Done");

      const labelHits = db.search("label:docs", 10);
      expect(labelHits.length).toBe(1);
      expect(labelHits[0].id).toBe(a.id);
    });
  });
});
