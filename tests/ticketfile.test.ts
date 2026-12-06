import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultColumns } from "../src/shared/constants";
import { TaskManagerDB } from "../src/store/db";
import {
  TICKET_DIR,
  TICKET_HEADER,
  fileText,
  parseTicket,
  renderTicket,
  ticketColsMap,
  ticketFileOf,
  type TicketFile,
} from "../src/store/ticketfile";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kaban-ticket-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ticketfile", () => {
  test("renderTicket round-trips with literal blocks, flow labels, header, and field order", () => {
    const f: TicketFile = {
      id: "KB-7",
      title: 'Fix "colon: spacing" & trailing spaces',
      status: "open",
      column: "Doing",
      priority: "high",
      assignee: "claude",
      labels: ["backend", "bug"],
      parent: "KB-1",
      due: "2026-05-01",
      link: "https://example.com/issue/7",
      human: false,
      created: "2026-04-01T12:00:00Z",
      subtasks: [
        { id: "KB-8", title: "Write tests", status: "done" },
        { id: "KB-9", title: "Ship fix", status: "open" },
      ],
      plan: {
        status: "approved",
        version: 2,
        approved_version: 2,
      },
      description: fileText("Line one\n  indented: still yaml-safe  \nLine two"),
      checklist: [
        { text: "One item", done: true },
        { text: fileText("Multi\nline item"), done: false },
      ],
      comments: [
        {
          id: 1,
          who: "alice",
          at: "2026-04-01T12:05:00Z",
          reply_to: 0,
          quote: "indented",
          section: "Overview",
          plan_version: 2,
          resolved: true,
          text: fileText("First comment\nSecond line"),
        },
      ],
    };
    // Omit reply_to if 0, like ticketFileOf does, or test explicit values
    delete f.comments![0].reply_to;
    f.comments![0].reply_to = 1;

    const rendered = renderTicket(f);
    expect(rendered.startsWith(`${TICKET_HEADER}\n`)).toBe(true);
    expect(rendered).toMatch(/labels:\s*\[\s*backend,\s*bug\s*\]/);
    expect(rendered).toMatch(/description:\s*\|-?\n/);
    expect(rendered).toMatch(/text:\s*\|-?\n/);

    const parsed = parseTicket(rendered);
    expect(parsed).toEqual(f);

    // Check deterministic key order in rendered YAML
    const keys = rendered
      .split("\n")
      .filter((line) => /^[a-z]+:/.test(line))
      .map((line) => line.split(":")[0]);
    expect(keys).toEqual([
      "id",
      "title",
      "status",
      "column",
      "priority",
      "assignee",
      "labels",
      "parent",
      "due",
      "link",
      "human",
      "created",
      "subtasks",
      "plan",
      "description",
      "checklist",
      "comments",
    ]);
  });

  test("ticketFileOf maps column roles and omits zero optional fields", () => {
    const tcols = ticketColsMap(defaultColumns());
    const parent = {
      id: "KB-1",
      title: "Parent",
      description: "",
      column: "doing",
      pos: 1,
      priority: "medium" as const,
      labels: ["z", "a"],
      checklist: [],
      comments: [],
      created: 1700000000000,
      updated: 1700000000000,
    };
    const subDone = {
      ...parent,
      id: "KB-2",
      title: "Sub",
      column: "done",
      labels: [],
      parent: "KB-1",
    };
    const tf = ticketFileOf(parent, tcols, [subDone]);
    expect(tf.status).toBe("open");
    expect(tf.column).toBe("In Progress");
    expect(tf.labels).toEqual(["a", "z"]);
    expect(tf.link).toBeUndefined();
    expect(tf.subtasks).toEqual([{ id: "KB-2", title: "Sub", status: "done" }]);
  });

  test("syncTicketFiles exports open tickets, removes finished/deleted, and preserves custom files", () => {
    const root = makeTempDir();
    const repoDir = path.join(root, "repo");
    mkdirSync(repoDir, { recursive: true });
    const db = TaskManagerDB.open(path.join(root, "tasks.db"), "me");

    try {
      const p = db.addProject("Repo", repoDir);
      const s = db.project(p.id);

      const t1 = s.createTask("me", "ui", {
        title: "Open ticket",
        description: "Line 1\nLine 2",
        link: "https://example.com/pr/1",
      });
      const t2 = s.createTask("me", "ui", {
        title: "Subtask",
        parent: t1.id,
      });

      const ticketDir = path.join(repoDir, TICKET_DIR);
      // Off by default
      expect(existsSync(path.join(ticketDir, `${t1.id}.yml`))).toBe(false);

      // Enable ticketStorage: "files" -> backfill open tickets
      const curSettings = s.board().settings;
      s.saveSettings("me", { ...curSettings, ticketStorage: "files" });

      const t1Path = path.join(ticketDir, `${t1.id}.yml`);
      const t2Path = path.join(ticketDir, `${t2.id}.yml`);
      expect(existsSync(t1Path)).toBe(true);
      expect(existsSync(t2Path)).toBe(true);

      const p1 = parseTicket(readFileSync(t1Path, "utf8"));
      expect(p1.link).toBe("https://example.com/pr/1");
      expect(p1.subtasks).toEqual([{ id: t2.id, title: "Subtask", status: "open" }]);

      // Hand-written YAML without TICKET_HEADER is preserved
      const customPath = path.join(ticketDir, "notes.yml");
      writeFileSync(customPath, "note: keep me\n", "utf8");

      // Manual edit to generated file gets overwritten on reconcile
      writeFileSync(t1Path, `${TICKET_HEADER}\nid: stale\n`, "utf8");
      s.updateTask("me", "ui", { id: t1.id, title: "Open ticket v2" });
      expect(parseTicket(readFileSync(t1Path, "utf8")).title).toBe("Open ticket v2");
      expect(readFileSync(customPath, "utf8")).toBe("note: keep me\n");

      // Re-parent t2 away -> parent subtasks updated
      const t3 = s.createTask("me", "ui", { title: "New parent" });
      s.updateTask("me", "ui", { id: t2.id, parent: t3.id });
      expect(parseTicket(readFileSync(t1Path, "utf8")).subtasks).toBeUndefined();
      expect(parseTicket(readFileSync(path.join(ticketDir, `${t3.id}.yml`), "utf8")).subtasks).toEqual([
        { id: t2.id, title: "Subtask", status: "open" },
      ]);

      // Move t2 to done -> removed from ticketDir, custom notes.yml still kept
      s.moveTask("me", "ui", { id: t2.id, column: "done" });
      expect(existsSync(t2Path)).toBe(false);
      expect(existsSync(customPath)).toBe(true);

      // Move t2 back to todo -> re-created
      s.moveTask("me", "ui", { id: t2.id, column: "todo" });
      expect(existsSync(t2Path)).toBe(true);

      // Delete t2 -> removed
      s.deleteTask("me", "ui", t2.id);
      expect(existsSync(t2Path)).toBe(false);
      expect(existsSync(customPath)).toBe(true);

      // Turn off ticketStorage -> removes generated files, keeps custom notes.yml
      s.saveSettings("me", { ...s.board().settings, ticketStorage: undefined });
      expect(existsSync(t1Path)).toBe(false);
      expect(existsSync(path.join(ticketDir, `${t3.id}.yml`))).toBe(false);
      expect(existsSync(customPath)).toBe(true);
    } finally {
      db.close();
    }
  });
});
