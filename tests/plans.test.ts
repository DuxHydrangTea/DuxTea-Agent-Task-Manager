import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskManagerDB } from "../src/store/db";
import { parsePlan } from "../src/store/planfile";

describe("implementation plans", () => {
  test("manages plan versions, approval guardrails, HTML plans, and removal", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-plans-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("Plans", "");
      const s = db.project(p.id);
      const task = s.createTask("me", "ui", { title: "feature" });

      expect(() => s.setPlan("bot", "mcp", { id: task.id, status: "draft" })).toThrow();

      const mdx = "---\ntitle: X\nstatus: draft\n---\nimport Foo from './foo'\n\n# Plan\n\n<Foo />\n";
      let got = s.setPlan("bot", "mcp", { id: task.id, body: mdx });
      expect(got.planStatus).toBe("draft");
      expect(got.planVersion).toBe(1);
      expect(got.plan).toBe("# Plan\n\n<Foo />");

      expect(() =>
        s.setPlan("bot", "mcp", { id: task.id, status: "approved" })
      ).toThrow(/human/);

      expect(() =>
        s.setPlan("me", "ui", { id: task.id, status: "approved", version: 0 })
      ).toThrow(/changed since/);

      got = s.setPlan("me", "ui", { id: task.id, status: "approved", version: 1 });
      expect(got.planStatus).toBe("approved");
      expect(got.planVersion).toBe(1);

      // Resending same body keeps approval
      got = s.setPlan("bot", "mcp", { id: task.id, body: mdx });
      expect(got.planStatus).toBe("approved");
      expect(got.planVersion).toBe(1);

      // Agent can't mark unreviewed body implemented
      expect(() =>
        s.setPlan("bot", "mcp", { id: task.id, body: "# Other plan", status: "implemented" })
      ).toThrow();

      got = s.setPlan("bot", "mcp", {
        id: task.id,
        body: "---\nstatus: implemented\n---\n# Other plan",
      });
      expect(got.planStatus).toBe("awaiting");

      s.setPlan("me", "ui", { id: task.id, body: mdx });
      s.setPlan("me", "ui", { id: task.id, status: "approved", version: 3 });

      got = s.setPlan("bot", "mcp", { id: task.id, body: "# Plan v2" });
      expect(got.planStatus).toBe("awaiting");
      expect(got.planVersion).toBe(4);

      const page =
        '<!DOCTYPE html><html><body><span class="badge status ok" data-status="approved">Approved</span></body></html>';
      got = s.setPlan("bot", "mcp", { id: task.id, body: page });
      expect(got.planStatus).toBe("awaiting");
      expect(got.planFormat).toBe("html");
      expect(got.planVersion).toBe(5);

      got = s.setPlan("bot", "mcp", {
        id: task.id,
        body: page.replace("approved", "draft"),
      });
      expect(got.planStatus).toBe("draft");

      expect(() => s.setPlan("bot", "mcp", { id: task.id, status: "bogus" })).toThrow();
      expect(s.task(task.id).plan).toContain('data-status="draft"');

      got = s.setPlan("me", "ui", { id: task.id, body: "" });
      expect(got.plan).toBeUndefined();
      expect(got.planStatus).toBeUndefined();
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parsePlan strips only leading MDX imports, not imports inside code blocks", () => {
    const src =
      "import X from './x'\n\n# Plan\n\n```python\nimport os\n```\n\n```js\nexport default 1\n```";
    const { body } = parsePlan(src);
    expect(body).toBe(
      "# Plan\n\n```python\nimport os\n```\n\n```js\nexport default 1\n```"
    );
  });

  test("rejects stale UI edits and preserves version numbering on delete", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-plans-stale-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("V", "");
      const s = db.project(p.id);
      const task = s.createTask("me", "ui", { title: "feature" });

      s.setPlan("bot", "mcp", { id: task.id, body: "# v1" });
      s.setPlan("bot", "mcp", { id: task.id, body: "# v2 from agent" });
      expect(() =>
        s.setPlan("me", "ui", {
          id: task.id,
          version: 1,
          body: "# v1 edited",
          status: "awaiting",
        })
      ).toThrow(/changed since/);

      const got = s.setPlan("me", "ui", {
        id: task.id,
        version: 2,
        body: "# v2 edited",
        status: "awaiting",
      });
      expect(got.planVersion).toBe(3);

      // Deviations + delete preserves version counter
      s.setPlan("me", "ui", { id: task.id, status: "approved", version: 3 });
      s.setPlan("bot", "mcp", {
        id: task.id,
        body: "# v4 dev",
        status: "implemented-deviations",
      });
      expect(() =>
        s.setPlan("bot", "mcp", { id: task.id, status: "implemented" })
      ).toThrow(/deviations/);

      s.setPlan("me", "ui", { id: task.id, body: "" });
      const readded = s.setPlan("bot", "mcp", { id: task.id, body: "# one" });
      expect(readded.planVersion).toBe(5);
      expect(readded.planStatus).toBe("awaiting");
      expect(readded.planApproved ?? 0).toBe(0);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
