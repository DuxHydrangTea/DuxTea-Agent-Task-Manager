import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PENDING_MERGE_LABEL,
  ROLE_CLOSED,
  ROLE_DONE,
  ROLE_PENDING_MERGE,
  closedColumnIn,
  doneColumn,
  finishedSet,
  startColumn,
} from "../src/shared/constants";
import type { Column } from "../src/shared/types";
import { TaskManagerDB } from "../src/store/db";

describe("column roles", () => {
  test("migrates pre-role columns idempotently", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-roles-mig-"));
    const dbPath = path.join(dir, "old.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
      CREATE TABLE columns (project TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL,
        wip INTEGER NOT NULL DEFAULT 0, pos INTEGER NOT NULL, PRIMARY KEY (project, id));
      INSERT INTO projects VALUES ('app','App','',1), ('odd','Odd','',2), ('custom','Custom','',3);
      INSERT INTO columns VALUES ('app','todo','Todo','#fff',0,0), ('app','shipped','Shipped','#fff',0,1);
      INSERT INTO columns VALUES ('odd','todo','Todo','#fff',0,0), ('odd','closed','Closed sale','#fff',0,1), ('odd','won','Won','#fff',0,2);
      INSERT INTO columns VALUES ('custom','todo','Todo','#fff',0,0), ('custom','merge','Chờ merge','#fff',0,1), ('custom','done','Done','#fff',0,2);
      INSERT INTO meta VALUES ('settings:app','{"prefix":"KB"}'), ('settings:odd','{"prefix":"KB"}'), ('settings:custom','{"prefix":"KB"}');
    `);
    raw.close();

    try {
      for (let run = 0; run < 2; run++) {
        const db = TaskManagerDB.open(dbPath, "me");
        try {
          const appMeta = db.project("app").meta();
          expect(appMeta.columns.map((c) => `${c.id}:${c.role}`).join(",")).toBe(
            "closed:closed,todo:,pending_merge:pending_merge,shipped:done"
          );

          const oddMeta = db.project("odd").meta();
          expect(oddMeta.columns.length).toBe(5);
          expect(oddMeta.columns[0].id).toBe("closed-2");
          expect(oddMeta.columns[2].role).toBe("");
          expect(oddMeta.columns[3].role).toBe(ROLE_PENDING_MERGE);
          expect(oddMeta.columns[4].role).toBe(ROLE_DONE);
          expect(db.project("custom").meta().columns.filter((c) => c.role === ROLE_PENDING_MERGE).map((c) => c.id)).toEqual(["merge"]);
          // Legacy display label is migrated to "Chờ Gộp" while the role/status key stays unchanged.
          expect(db.project("custom").meta().columns.find((c) => c.id === "merge")).toMatchObject({
            name: PENDING_MERGE_LABEL,
            role: ROLE_PENDING_MERGE,
          });
        } finally {
          db.close();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("validates roles, counts open vs finished, and preserves roles on reorder/import", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-roles-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("Roles", "");
      const s = db.project(p.id);
      const b = s.meta();
      expect(doneColumn(b.columns)?.id).toBe("done");
      expect(closedColumnIn(b.columns)?.id).toBe("closed");
      expect(b.columns[0].id).toBe("closed");
      expect(b.settings.perms.close).toBe(false);

      const a = s.createTask("me", "ui", { title: "open" });
      expect(a.column).toBe("todo");
      const d = s.createTask("me", "ui", { title: "shipped" });
      const c = s.createTask("me", "ui", { title: "wontfix" });
      s.moveTask("me", "ui", { id: d.id, column: "done" });
      s.moveTask("me", "ui", { id: c.id, column: "closed" });
      expect(s.counts()).toEqual({ open: 1, total: 3 });

      const twoDone = b.columns.map((col, idx) =>
        idx === 0 ? { ...col, role: ROLE_DONE } : { ...col }
      );
      expect(() => s.saveColumns("me", twoDone)).toThrow(/only one done/);

      const badRole = b.columns.map((col, idx) =>
        idx === 0 ? { ...col, role: "archived" } : { ...col }
      );
      expect(() => s.saveColumns("me", badRole)).toThrow(/unknown role/);

      const reordered = [...b.columns.slice(1), b.columns[0]];
      s.saveColumns("me", reordered);
      const b2 = s.meta();
      expect(b2.columns[b2.columns.length - 1].role).toBe(ROLE_CLOSED);
      expect(b2.columns[b2.columns.length - 2].role).toBe(ROLE_DONE);
      expect(s.counts().open).toBe(1);

      const full = s.board();
      s.importBoard("me", full);
      expect(closedColumnIn(s.meta().columns)?.id).toBe("closed");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("doneColumn fallback skips closed columns and pending merges", () => {
    const cols: Column[] = [
      { id: "x", name: "X", color: "#fff", role: ROLE_CLOSED },
      { id: "a", name: "A", color: "#fff", role: "" },
      { id: "b", name: "B", color: "#fff", role: "" },
      { id: "merge", name: "Chờ merge", color: "#fff", role: ROLE_PENDING_MERGE },
    ];
    expect(doneColumn(cols)?.id).toBe("b");
    expect(startColumn(cols)?.id).toBe("a");
    const fin = finishedSet(cols);
    expect(fin.has("b")).toBe(true);
    expect(fin.has("x")).toBe(true);
    expect(fin.has("a")).toBe(false);
    expect(fin.has("merge")).toBe(false);
  });
});
