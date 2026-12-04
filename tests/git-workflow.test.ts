import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { KanbanDB } from "../src/store/db";

function git(cwd: string, ...args: string[]): string {
  const res = Bun.spawnSync(["git", ...args], { cwd });
  if (res.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(res.stderr)}`);
  }
  return new TextDecoder().decode(res.stdout).trim();
}

function initTempGitRepo(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "duxtea-git-"));
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.email", "test@duxtea.local");
  git(dir, "config", "user.name", "DuxTea Test");
  writeFileSync(path.join(dir, "README.md"), "# init\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "chore: initial commit");
  return dir;
}

describe("Git branch, approveTask, and mergeTask workflow", () => {
  test("validates branch names, resolves hierarchical branches, and auto-commits parent before subtask branch", () => {
    const repoDir = initTempGitRepo();
    const dbDir = mkdtempSync(path.join(os.tmpdir(), "duxtea-db-"));
    const db = KanbanDB.open(path.join(dbDir, "k.db"), "me");
    try {
      db.addProject("Demo", repoDir);
      const s = db.project("demo");

      expect(() =>
        s.createTask("me", "ui", { title: "Bad branch", branch: "bad branch name" })
      ).toThrow(/invalid git branch name/);

      const parent = s.createTask("me", "ui", {
        title: "Parent feature",
        branch: "feat/parent",
        commitMessage: "feat: parent work",
      });
      const b1 = s.ensureTaskBranch(parent);
      expect(b1?.created).toBe(true);
      expect(b1?.baseBranch).toBe("main");

      // Switch to parent branch and leave uncommitted changes before creating 1st subtask branch
      git(repoDir, "checkout", "feat/parent");
      writeFileSync(path.join(repoDir, "parent.txt"), "from parent\n");

      const sub1 = s.createTask("me", "ui", {
        title: "Subtask 1",
        parent: parent.id,
        branch: "feat/sub-1",
      });
      const b2 = s.ensureTaskBranch(sub1);
      expect(b2?.created).toBe(true);
      expect(b2?.baseBranch).toBe("feat/parent");
      expect(git(repoDir, "status", "--porcelain")).toBe("");
      expect(git(repoDir, "log", "-1", "--pretty=%s", "feat/sub-1")).toBe("feat: parent work");

      const sub2 = s.createTask("me", "ui", {
        title: "Subtask 2",
        parent: parent.id,
        branch: "feat/sub-2",
      });
      const b3 = s.ensureTaskBranch(sub2);
      expect(b3?.created).toBe(true);
      expect(b3?.baseBranch).toBe("feat/sub-1");
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  });

  test("approveTask checks out task branch before committing, and mergeTask handles dirty tree, clean merge, and conflict abort", () => {
    const repoDir = initTempGitRepo();
    const dbDir = mkdtempSync(path.join(os.tmpdir(), "duxtea-db-"));
    const db = KanbanDB.open(path.join(dbDir, "k.db"), "me");
    try {
      db.addProject("Demo", repoDir);
      const s = db.project("demo");

      const t = s.createTask("me", "ui", {
        title: "Add feature file",
        branch: "feat/add-file",
        commitMessage: "feat: add feature.txt via approveTask",
      });
      s.ensureTaskBranch(t);

      // Stay on main while modifying a file, then approveTask should checkout feat/add-file and commit there
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
      writeFileSync(path.join(repoDir, "feature.txt"), "hello\n");
      const approved = s.approveTask("me", t.id);
      expect(approved.committed).toBe(true);
      expect(approved.task.column).toBe("done");
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feat/add-file");
      expect(git(repoDir, "log", "-1", "--pretty=%s", "feat/add-file")).toBe(
        "feat: add feature.txt via approveTask"
      );

      // mergeTask requires allowMergeToBase setting
      expect(() => s.mergeTask("me", t.id)).toThrow(/disabled/);

      const meta = s.meta();
      s.saveSettings("me", { ...meta.settings, allowMergeToBase: true, baseBranch: "main" });

      // mergeTask rejects dirty working tree
      writeFileSync(path.join(repoDir, "dirty.txt"), "uncommitted\n");
      expect(() => s.mergeTask("me", t.id)).toThrow(/uncommitted changes/);
      rmSync(path.join(repoDir, "dirty.txt"));

      // Clean merge succeeds
      const merged = s.mergeTask("me", t.id);
      expect(merged).toEqual({ branch: "feat/add-file", baseBranch: "main", merged: true });
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");

      // Conflict aborts cleanly leaving working tree clean
      const conflictTask = s.createTask("me", "ui", {
        title: "Conflicting change",
        branch: "feat/conflict",
        commitMessage: "feat: conflict",
      });
      s.ensureTaskBranch(conflictTask);
      writeFileSync(path.join(repoDir, "README.md"), "# main change\n");
      git(repoDir, "add", "-A");
      git(repoDir, "commit", "-m", "chore: main change");

      git(repoDir, "checkout", "feat/conflict");
      writeFileSync(path.join(repoDir, "README.md"), "# branch change\n");
      git(repoDir, "add", "-A");
      git(repoDir, "commit", "-m", "feat: branch change");

      expect(() => s.mergeTask("me", conflictTask.id)).toThrow();
      expect(git(repoDir, "status", "--porcelain")).toBe("");
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  });
});
