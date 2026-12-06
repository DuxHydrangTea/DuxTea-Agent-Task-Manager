import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskManagerDB } from "../src/store/db";

describe("comments and anchors", () => {
  test("validates anchors, flattens replies, enforces UI-only resolve/delete, and re-links on import", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-comments-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("C", "");
      const s = db.project(p.id);
      const a = s.createTask("me", "ui", { title: "A" });
      const anchor = {
        quote: "  atomic   write:\n temp file ",
        prefix: `${"x".repeat(100)} before`,
        suffix: `after ${"y".repeat(100)}`,
        section: "Proposed approach",
        planVersion: 99,
      };

      expect(() => s.addComment("me", "ui", { id: a.id, text: "why?", anchor })).toThrow(
        /no plan/
      );

      db.db
        .query(`UPDATE tasks SET plan=?, plan_version=1 WHERE project=? AND id=?`)
        .run("# A\n\natomic write: temp file, rename", p.id, a.id);

      const c = s.addComment("me", "ui", {
        id: a.id,
        text: "Windows rename?",
        anchor,
      });
      expect(c.quote).toBe("atomic write: temp file");
      expect(c.prefix?.length).toBe(64);
      expect(c.prefix?.endsWith(" before")).toBe(true);
      expect(c.suffix?.length).toBe(64);
      expect(c.planVersion).toBe(1);
      expect(c.section).toBe("Proposed approach");

      expect(() =>
        s.addComment("me", "ui", {
          id: a.id,
          text: "x",
          anchor: { quote: "q".repeat(501) },
        })
      ).toThrow(/500 characters/);

      // Reply flattening & cross-task protection
      const r1 = s.addComment("bot", "mcp", {
        id: a.id,
        text: "changed in v2",
        reply_to: c.id,
      });
      expect(r1.replyTo).toBe(c.id);

      const r2 = s.addComment("me", "ui", {
        id: a.id,
        text: "thanks",
        reply_to: r1.id,
      });
      expect(r2.replyTo).toBe(c.id);

      const b = s.createTask("me", "ui", { title: "B" });
      expect(() =>
        s.addComment("me", "ui", { id: b.id, text: "x", reply_to: c.id })
      ).toThrow();

      // Resolve rules
      expect(() => s.resolveComment("bot", "mcp", a.id, c.id, true)).toThrow();
      expect(() => s.resolveComment("me", "ui", a.id, r1.id, true)).toThrow();
      s.resolveComment("me", "ui", a.id, c.id, true);

      const got = s.task(a.id);
      expect(got.comments.length).toBe(3);
      expect(got.comments[0].resolved).toBe(true);
      expect(got.comments[0].quote).toBe("atomic write: temp file");

      // Import preserves anchors and re-links replies to new comment IDs
      const full = s.board();
      const p2 = db.addProject("C2", "");
      const s2 = db.project(p2.id);
      s2.importBoard("me", full);
      const t2 = s2.task(a.id);
      expect(t2.comments.length).toBe(3);
      expect(t2.comments[1].replyTo).toBe(t2.comments[0].id);
      expect(t2.comments[0].quote).toBe(c.quote);
      expect(t2.comments[0].resolved).toBe(true);

      // Delete rules
      expect(() => s.deleteComment("bot", "mcp", a.id, c.id)).toThrow();
      const extra = s.addComment("me", "ui", {
        id: a.id,
        text: "tmp",
        anchor: { quote: "temp file" },
      });
      const r = s.addComment("me", "ui", {
        id: a.id,
        text: "r",
        reply_to: extra.id,
      });
      s.deleteComment("me", "ui", a.id, r.id);
      expect(s.task(a.id).comments.length).toBe(4);

      s.deleteComment("me", "ui", a.id, c.id);
      const afterThreadDelete = s.task(a.id).comments;
      expect(afterThreadDelete.length).toBe(1);
      expect(afterThreadDelete[0].id).toBe(extra.id);

      expect(() => s.deleteComment("me", "ui", b.id, extra.id)).toThrow();
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("migrates pre-anchor comments table cleanly", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-comments-mig-"));
    const dbPath = path.join(dir, "old.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE comments (id INTEGER PRIMARY KEY, project TEXT NOT NULL, task_id TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, t INTEGER NOT NULL);
      INSERT INTO comments(project,task_id,who,text,t) VALUES ('p','KB-1','me','old one',1);
    `);
    raw.close();

    const db = TaskManagerDB.open(dbPath, "me");
    try {
      const row = db.db
        .query(`SELECT who,quote,reply_to,resolved FROM comments WHERE text='old one'`)
        .get() as { who: string; quote: string; reply_to: number; resolved: number };
      expect(row).toEqual({ who: "me", quote: "", reply_to: 0, resolved: 0 });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
