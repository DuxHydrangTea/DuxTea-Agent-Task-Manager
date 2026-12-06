import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLAN_STORAGE_FILES } from "../src/shared/constants";
import { TaskManagerDB } from "../src/store/db";
import {
  PLAN_DIR,
  newPlanPath,
  planFile,
  readPlanFile,
  writePlanFile,
} from "../src/store/planfile";
import { getSettings } from "../src/store/store";

function trySymlink(target: string, linkPath: string, type: "file" | "dir" = "file"): boolean {
  try {
    symlinkSync(target, linkPath, type);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EPERM") {
      return false;
    }
    throw err;
  }
}

describe("plan files & two-way sync", () => {
  test("newPlanPath generates deterministic POSIX paths", () => {
    expect(newPlanPath({ id: "KB-1", title: "日本語" })).toBe(`${PLAN_DIR}/kb-1-plan.mdx`);
    expect(newPlanPath({ id: "KB-1", title: "Dark mode!" })).toBe(
      `${PLAN_DIR}/kb-1-dark-mode.mdx`
    );
    expect(newPlanPath({ id: "KB-1", title: `${"a".repeat(47)} b` })).toBe(
      `${PLAN_DIR}/kb-1-${"a".repeat(47)}.mdx`
    );
  });

  test("readPlanFile blocks traversal/symlinks and bundles html-plan-report assets", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-pf-in-"));
    const out = mkdtempSync(path.join(os.tmpdir(), "ak-pf-out-"));
    try {
      writeFileSync(path.join(dir, "p.mdx"), "# plan");
      writeFileSync(path.join(out, "x.md"), "secret");

      const ok = readPlanFile(dir, "p.mdx");
      expect(ok).toEqual({ content: "# plan", rel: "p.mdx" });

      for (const bad of [
        `../${path.basename(out)}/x.md`,
        path.join(out, "x.md"),
        "p.txt",
      ]) {
        expect(() => readPlanFile(dir, bad)).toThrow();
      }

      if (trySymlink(path.join(out, "x.md"), path.join(dir, "link.md"))) {
        expect(() => readPlanFile(dir, "link.md")).toThrow();
      }
      if (trySymlink(out, path.join(dir, "away"), "dir")) {
        expect(() => planFile(dir, "away/new/plan.mdx")).toThrow();
      }
      expect(() => readPlanFile("", "p.md")).toThrow();

      // html-plan-report _assets inlining
      mkdirSync(path.join(dir, ".plan", "_assets"), { recursive: true });
      writeFileSync(path.join(dir, ".plan", "_assets", "plan.css"), "body{}");
      writeFileSync(path.join(dir, ".plan", "_assets", "plan.js"), "var x=1");
      const page =
        '<!DOCTYPE html>\n<html><head>\n<link rel="stylesheet" href="_assets/plan.css">\n<script src="_assets/plan.js"></script>\n</head>' +
        '<body><a class="back" href="index.html">← All plans</a><h1>Fix</h1></body></html>';
      writeFileSync(path.join(dir, ".plan", "x.plan.html"), page);

      const bundled = readPlanFile(dir, ".plan/x.plan.html");
      expect(bundled.content).toContain("<style>\nbody{}");
      expect(bundled.content).toContain("var x=1");
      expect(bundled.content).not.toContain("All plans");
      expect(bundled.content).toContain("plan-bundle");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("two-way sync between board and .duxtea-agent-task-manager/plans/", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ak-pf-db-"));
    const repo = mkdtempSync(path.join(os.tmpdir(), "ak-pf-repo-"));
    const db = TaskManagerDB.open(path.join(dir, "k.db"), "me");
    try {
      const p = db.addProject("Spec", repo);
      const s = db.project(p.id);
      const st = getSettings(s.db, s.pid);
      st.planStorage = PLAN_STORAGE_FILES;
      s.saveSettings("me", st);

      const readRepo = (rel: string) => readFileSync(path.join(repo, rel), "utf8");
      const spec = `${PLAN_DIR}/kb-1-search.mdx`;
      mkdirSync(path.join(repo, PLAN_DIR), { recursive: true });
      writeFileSync(
        path.join(repo, spec),
        "---\ntitle: Search\n---\nimport X from './x'\n\n# Search\n\nv1 text\n"
      );

      const a = s.createTask("me", "ui", { title: "Search" });
      let got = s.setPlan("bot", "mcp", { id: a.id, path: spec });
      expect(got.planPath).toBe(spec);
      expect(got.planVersion).toBe(1);
      expect(got.planStatus).toBe("awaiting");
      expect(readRepo(spec)).toContain("status: awaiting");
      expect(readRepo(spec)).toContain("title: Search");
      expect(readRepo(spec)).toContain("import X from './x'");

      // Approving on board writes status to file without bumping version
      got = s.setPlan("me", "ui", { id: a.id, status: "approved", version: 1 });
      expect(got.planVersion).toBe(1);
      expect(readRepo(spec)).toContain("status: approved");

      // Editing on disk creates v2 awaiting on RefreshPlans
      writeFileSync(path.join(repo, spec), readRepo(spec).replace("v1 text", "v2 text"));
      s.refreshPlans();
      got = s.task(a.id);
      expect(got.planVersion).toBe(2);
      expect(got.planStatus).toBe("awaiting");
      expect(got.plan).toContain("v2 text");

      // Refreshing unchanged file does not bump version
      s.refreshPlans();
      expect(s.task(a.id).planVersion).toBe(2);

      // Board edit writes back to file
      s.setPlan("me", "ui", {
        id: a.id,
        body: "# Search\n\nedited on the board",
        status: "awaiting",
      });
      expect(readRepo(spec)).toContain("edited on the board");

      // Write refuses symlinks (when OS permits symlink creation)
      const victimDir = mkdtempSync(path.join(os.tmpdir(), "ak-pf-vic-"));
      try {
        const victim = path.join(victimDir, "victim.mdx");
        writeFileSync(victim, "keep");
        if (trySymlink(victim, path.join(repo, PLAN_DIR, "sym.mdx"))) {
          expect(() => writePlanFile(repo, `${PLAN_DIR}/sym.mdx`, "# x", "draft", false)).toThrow();
          expect(readFileSync(victim, "utf8")).toBe("keep");
        }
      } finally {
        rmSync(victimDir, { recursive: true, force: true });
      }

      // Backfill check when plan created on board in files mode
      const b = s.createTask("me", "ui", { title: "Dark mode!" });
      got = s.setPlan("me", "ui", { id: b.id, body: "# Dark mode" });
      expect(got.planPath).toBe(`${PLAN_DIR}/${b.id.toLowerCase()}-dark-mode.mdx`);
      expect(readRepo(got.planPath!)).toContain("# Dark mode");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
