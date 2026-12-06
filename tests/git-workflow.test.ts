import { describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LEGACY_DATA_DIR } from "../src/shared/brand";
import { TaskManagerDB } from "../src/store/db";
import { createApp } from "../src/server/app";
import type { BasePushPreview, TaskWorktreeStatus } from "../src/shared/types";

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
  test("reuses an existing worktree at its previous location", () => {
    const repo = initTempGitRepo();
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      const store = db.project(db.addProject("Upgrade worktree", repo).id);
      const task = store.createTask("me", "ui", { title: "Unfinished work" });
      const branch = `task/${task.id.toLowerCase()}`;
      const existing = path.join(repo, LEGACY_DATA_DIR, "worktrees", task.id);
      mkdirSync(path.dirname(existing), { recursive: true });
      git(repo, "worktree", "add", "-b", branch, existing, "main");
      writeFileSync(path.join(existing, "local.txt"), "uncommitted work");

      expect(store.ensureTaskWorktree(task)).toMatchObject({ created: false, worktree: existing, branch });
      expect(store.task(task.id).worktree).toBe(existing);
      expect(readFileSync(path.join(existing, "local.txt"), "utf8")).toBe("uncommitted work");
    } finally {
      db.close();
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test("previews and pushes the confirmed base commit to its upstream branch only", async () => {
    const repoDir = initTempGitRepo();
    const remoteDir = mkdtempSync(path.join(os.tmpdir(), "duxtea-push-remote-"));
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      git(remoteDir, "init", "--bare", "-b", "stable");
      git(remoteDir, "config", "user.email", "remote@example.invalid");
      git(remoteDir, "config", "user.name", "Remote fixture");
      git(repoDir, "remote", "add", "origin", remoteDir);
      git(repoDir, "switch", "-c", "release");
      git(repoDir, "push", "-u", "origin", "release:stable");
      const original = git(remoteDir, "rev-parse", "refs/heads/stable");
      git(repoDir, "commit", "--allow-empty", "-m", "First release change");
      git(repoDir, "switch", "-c", "private-task");
      db.addProject("Demo", repoDir);
      const store = db.project("demo");
      store.saveSettings("me", { ...store.meta().settings, baseBranch: "release" });
      const app = createApp(db);
      const url = "http://127.0.0.1:7777/api/p/demo/git/push";
      const preview = async () => {
        const response = await app.request(url);
        expect(response.status).toBe(200);
        return await response.json() as BasePushPreview;
      };
      const push = (token?: string) => app.request(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });

      const stale = await preview();
      expect(stale).toMatchObject({ branch: "release", remote: "origin", targetBranch: "stable", count: 1 });
      expect(stale.commits[0]).toContain("First release change");
      expect(git(remoteDir, "rev-parse", "refs/heads/stable")).toBe(original);
      expect((await push()).status).toBe(400);

      const second = git(repoDir, "commit-tree", "release^{tree}", "-p", "release", "-m", "Second release change");
      git(repoDir, "update-ref", "refs/heads/release", second);
      git(repoDir, "tag", "-a", "release-tag", second, "-m", "Keep tag local");
      git(repoDir, "config", "push.followTags", "true");
      writeFileSync(path.join(repoDir, "uncommitted.txt"), "keep local");
      expect((await push(stale.token)).status).toBe(409);
      expect(git(remoteDir, "rev-parse", "refs/heads/stable")).toBe(original);

      const current = await preview();
      expect(current.count).toBe(2);
      const result = await push(current.token);
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ branch: "release", remote: "origin", targetBranch: "stable", count: 2 });
      expect(git(remoteDir, "rev-parse", "refs/heads/stable")).toBe(second);
      expect(git(repoDir, "rev-parse", "refs/remotes/origin/stable")).toBe(second);
      expect(git(remoteDir, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/tags")).toBe("refs/heads/stable");
      expect(git(repoDir, "branch", "--show-current")).toBe("private-task");
      expect(git(repoDir, "status", "--porcelain")).toContain("uncommitted.txt");
      expect((await preview()).count).toBe(0);

      const remoteAdvance = git(remoteDir, "commit-tree", "stable^{tree}", "-p", "stable", "-m", "New remote work");
      git(remoteDir, "update-ref", "refs/heads/stable", remoteAdvance);
      expect((await app.request(url)).status).toBe(409);
      expect(git(remoteDir, "rev-parse", "refs/heads/stable")).toBe(remoteAdvance);

      git(repoDir, "branch", "new-base", second);
      store.saveSettings("me", { ...store.meta().settings, baseBranch: "new-base" });
      expect(await preview()).toMatchObject({ branch: "new-base", remote: "origin", targetBranch: "new-base", count: 3 });
      expect(git(remoteDir, "for-each-ref", "--format=%(refname)", "refs/heads")).toBe("refs/heads/stable");
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(remoteDir, { recursive: true, force: true });
    }
  }, 60_000);

  test("hands off the same worktree and preserves staged, unstaged and local files", () => {
    const repoDir = initTempGitRepo();
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      db.addProject("Demo", repoDir);
      const store = db.project("demo");
      store.joinAgent("alpha");
      store.joinAgent("beta");
      writeFileSync(path.join(repoDir, ".gitignore"), "local.env\n");
      git(repoDir, "add", ".gitignore");
      git(repoDir, "commit", "-m", "Ignore local config");
      const task = store.createTask("me", "ui", { title: "Worktree handoff", branch: "feature", column: "doing", assignee: "alpha" });
      const { worktree } = store.ensureTaskWorktree(task);
      writeFileSync(path.join(worktree, "README.md"), "staged\n");
      git(worktree, "add", "README.md");
      writeFileSync(path.join(worktree, "README.md"), "unstaged\n");
      writeFileSync(path.join(worktree, "draft.txt"), "draft");
      writeFileSync(path.join(worktree, "local.env"), "local");
      const status = git(worktree, "status", "--porcelain");
      const index = git(worktree, "write-tree");
      const head = git(worktree, "rev-parse", "HEAD");
      const input = (expectedRevision: number) => ({ id: task.id, requestId: randomUUID(), expectedRevision });
      const stopped = (revision: number) => ({ ...input(revision), stopped: true, target: "beta" });
      const lease = () => randomBytes(32).toString("base64url");

      git(worktree, "switch", "--detach");
      expect(store.handoffs.prepare("alpha", "mcp", { ...input(0), note: "Stopped" }).snapshot?.git.issue).toContain("detached HEAD");
      expect(() => store.handoffs.confirm("me", stopped(1))).toThrow(/detached HEAD/);
      expect(store.handoffs.get(task.id).state).toBe("pending");
      git(worktree, "switch", "feature");
      git(repoDir, "worktree", "lock", worktree);
      const ready = store.handoffs.confirm("me", stopped(1));
      expect(ready.git).toMatchObject({ mode: "worktree", head, dirty: true, branch: "feature" });
      git(worktree, "reset", "--soft", "HEAD");
      const nextHead = git(worktree, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "External head change");
      git(worktree, "update-ref", "HEAD", nextHead);
      expect(() => store.handoffs.resume("beta", { ...input(2), token: lease() })).toThrow(/HEAD đã thay đổi/);
      expect(store.handoffs.get(task.id).state).toBe("ready");
      store.handoffs.confirm("me", stopped(2));
      const resumed = store.handoffs.resume("beta", { ...input(3), token: lease() });
      expect(resumed.git).toMatchObject({ path: worktree, branch: "feature", head: nextHead, dirty: true });
      expect(git(worktree, "write-tree")).toBe(index);
      expect(git(worktree, "status", "--porcelain")).toBe(status);
      expect(readFileSync(path.join(worktree, "README.md"), "utf8")).toBe("unstaged\n");
      expect(readFileSync(path.join(worktree, "draft.txt"), "utf8")).toBe("draft");
      expect(readFileSync(path.join(worktree, "local.env"), "utf8")).toBe("local");
      expect(git(repoDir, "rev-parse", "HEAD")).toBe(head);
      git(repoDir, "worktree", "unlock", worktree);
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
    }
  }, 20_000);

  test("reports real Git state and locally unpushed commits through the task endpoint", async () => {
    const repoDir = initTempGitRepo();
    const db = TaskManagerDB.open(":memory:", "me");
    try {
      db.addProject("Demo", repoDir);
      const store = db.project("demo");
      const task = store.createTask("me", "ui", { title: "Check Git", branch: "feature" });
      const app = createApp(db);
      const url = `http://127.0.0.1:7777/api/p/demo/tasks/${task.id}/git`;
      const status = async () => {
        const res = await app.request(url);
        expect(res.status).toBe(200);
        return res.json();
      };

      expect(await status()).toMatchObject({ problem: "missing_branch" });
      git(repoDir, "switch", "-c", "feature");
      expect(await status()).toMatchObject({ merged: true, dirty: false });
      expect(await status()).not.toHaveProperty("ahead");

      git(repoDir, "remote", "add", "origin", repoDir);
      git(repoDir, "update-ref", "refs/remotes/origin/feature", "HEAD");
      git(repoDir, "branch", "--set-upstream-to=origin/feature", "feature");
      git(repoDir, "commit", "--allow-empty", "-m", "local change");
      writeFileSync(path.join(repoDir, "draft.txt"), "draft");
      expect(await status()).toMatchObject({
        branch: "feature",
        baseBranch: "main",
        commit: git(repoDir, "rev-parse", "--short", "HEAD"),
        merged: false,
        dirty: true,
        upstream: "origin/feature",
        ahead: 1,
      });
      store.moveTask("me", "ui", { id: task.id, column: "review" });
      expect(store.task(task.id).commitMessage).toBe("local change");

      const baseOnly = store.createTask("me", "ui", { title: "No branch commits", branch: "main" });
      store.moveTask("me", "ui", { id: baseOnly.id, column: "done" });
      expect(store.task(baseOnly.id).commitMessage).toBe(`${baseOnly.id}: No branch commits`);
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
    }
  }, 20_000);

  test("validates branch names, resolves hierarchical branches, and auto-commits parent before subtask branch", () => {
    const repoDir = initTempGitRepo();
    const dbDir = mkdtempSync(path.join(os.tmpdir(), "duxtea-db-"));
    const db = TaskManagerDB.open(path.join(dbDir, "k.db"), "me");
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
    const db = TaskManagerDB.open(path.join(dbDir, "k.db"), "me");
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
      expect(approved.task.commitMessage).toBe("feat: add feature.txt via approveTask");
      expect(approved.committed).toBe(true);
      expect(approved.task.column).toBe("done");
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feat/add-file");
      expect(git(repoDir, "log", "-1", "--pretty=%s", "feat/add-file")).toBe(
        "feat: add feature.txt via approveTask"
      );

      // mergeTask requires allowMergeToBase setting
      expect(() => s.mergeTask("me", t.id)).toThrow(/đang tắt/);

      const meta = s.meta();
      s.saveSettings("me", { ...meta.settings, allowMergeToBase: true, baseBranch: "main" });

      // mergeTask rejects dirty working tree
      writeFileSync(path.join(repoDir, "dirty.txt"), "uncommitted\n");
      expect(() => s.mergeTask("me", t.id)).toThrow(/chưa commit/);
      rmSync(path.join(repoDir, "dirty.txt"));

      // Clean merge succeeds and marks task merged
      const merged = s.mergeTask("me", t.id);
      expect(merged).toEqual({ branch: "feat/add-file", baseBranch: "main", merged: true });
      expect(s.task(t.id).merged).toBe(true);
      expect(() => s.mergeTask("me", t.id)).toThrow(/đã được merge/);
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

      expect(() => s.mergeTask("me", conflictTask.id)).toThrow(/Chờ merge/);
      expect(s.approveTask("me", conflictTask.id).task.column).toBe("pending_merge");
      expect(() => s.mergeTask("me", conflictTask.id)).toThrow(/Xung đột/);
      expect(s.task(conflictTask.id)).toMatchObject({ column: "pending_merge" });
      expect(s.task(conflictTask.id).merged).toBeUndefined();
      expect(git(repoDir, "status", "--porcelain")).toBe("");
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  }, 20_000);

  test("parallel git worktree lifecycle: isolation, branch checks, safe deletion, and merge cleanup", async () => {
    const repoDir = initTempGitRepo();
    const dbDir = mkdtempSync(path.join(os.tmpdir(), "duxtea-db-"));
    const db = TaskManagerDB.open(path.join(dbDir, "k.db"), "me");
    try {
      writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\nlocal.env\n");
      git(repoDir, "add", ".gitignore");
      git(repoDir, "commit", "-m", "Ignore local files and dependencies");
      mkdirSync(path.join(repoDir, "node_modules"));
      writeFileSync(path.join(repoDir, "node_modules", "dependency"), "shared");
      db.addProject("Demo", repoDir);
      const s = db.project("demo");
      const app = createApp(db);
      const worktreeRows = async (): Promise<TaskWorktreeStatus[]> => {
        const response = await app.request("http://127.0.0.1:7777/api/p/demo/worktrees");
        expect(response.status).toBe(200);
        return response.json() as Promise<TaskWorktreeStatus[]>;
      };
      const meta = s.meta();
      s.saveSettings("me", {
        ...meta.settings,
        useWorktrees: true,
        allowMergeToBase: true,
        baseBranch: "main",
      });
      expect(s.meta().settings.useWorktrees).toBe(true);

      // 1. Two parallel tasks get isolated worktrees while main repo stays on main
      const t1 = s.createTask("me", "ui", {
        title: "Parallel Task 1",
        branch: "feat/wt-1",
        commitMessage: "feat: task 1 worktree commit",
      });
      const t2 = s.createTask("me", "ui", {
        title: "Parallel Task 2",
        commitMessage: "feat: task 2 worktree commit",
      });

      const w1 = s.ensureTaskWorktree(t1);
      const started = s.startTask("me", t2.id, "doing", "Working in isolation");
      expect(started.task.column).toBe("doing");
      expect(started.task.assignee).toBe("me");
      expect(started.task.branch).toBe(`task/${t2.id.toLowerCase()}`);
      expect(started.task.comments.map((comment) => comment.text)).toEqual(["Working in isolation"]);
      const w2 = s.ensureTaskWorktree(started.task);
      expect(w1.created).toBe(true);
      expect(w2.created).toBe(false);
      expect(started.task.worktree).toBe(w2.worktree);
      expect(existsSync(w1.worktree)).toBe(true);
      expect(existsSync(w2.worktree)).toBe(true);
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
      expect(git(repoDir, "status", "--porcelain")).toBe("");
      expect((await worktreeRows()).find((row) => row.taskId === t1.id)).toEqual({
        taskId: t1.id,
        title: t1.title,
        branch: w1.branch,
        path: w1.worktree,
      });
      git(repoDir, "worktree", "lock", "--reason", "test lock", w1.worktree);
      expect((await worktreeRows()).find((row) => row.taskId === t1.id)?.blocker).toContain("đang bị khóa");
      git(repoDir, "worktree", "unlock", w1.worktree);

      expect(() => s.updateTask("me", "ui", { id: t1.id, branch: "feat/other" })).toThrow(/Không thể đổi nhánh/);
      s.moveTask("me", "ui", { id: t1.id, column: "pending_merge" });
      git(w1.worktree, "switch", "-c", "feat/other");
      expect((await worktreeRows()).find((row) => row.taskId === t1.id)?.blocker).toContain("feat/other");
      expect(() => s.approveTask("me", t1.id)).toThrow(/cần checkout nhánh feat\/wt-1/);
      expect(() => s.mergeTask("me", t1.id)).toThrow(/cần checkout nhánh feat\/wt-1/);
      expect(s.task(t1.id).column).toBe("pending_merge");
      expect(s.task(t1.id).merged).toBeUndefined();
      git(w1.worktree, "switch", w1.branch);

      // 2. Concurrent edits in both worktrees; approving t1 commits ONLY t1 without touching t2 or main
      writeFileSync(path.join(w1.worktree, "file1.txt"), "one\n");
      writeFileSync(path.join(w2.worktree, "file2.txt"), "two\n");
      const ap1 = s.approveTask("me", t1.id);
      expect(ap1.committed).toBe(true);
      expect(ap1.task.column).toBe("pending_merge");
      expect(git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
      expect(git(w1.worktree, "status", "--porcelain")).toBe("");
      expect(git(w2.worktree, "status", "--porcelain")).toContain("file2.txt");

      // 3. Subtask auto-commits dirty parent worktree before branching off it
      writeFileSync(path.join(w1.worktree, "file1-extra.txt"), "extra\n");
      const sub = s.createTask("me", "ui", {
        title: "Subtask off T1",
        parent: t1.id,
        branch: "feat/wt-1-sub",
      });
      const wSub = s.ensureTaskWorktree(sub);
      expect(wSub.baseBranch).toBe("feat/wt-1");
      expect(existsSync(path.join(wSub.worktree, "file1-extra.txt"))).toBe(true);
      expect(readFileSync(path.join(wSub.worktree, "file1-extra.txt"), "utf8").trim()).toBe("extra");
      const localFile = path.join(wSub.worktree, "uncommitted.txt");
      writeFileSync(localFile, "keep this work");
      expect(() => s.deleteTask("me", "ui", t1.id)).toThrow(/còn thay đổi chưa commit/);
      expect(s.task(t1.id).worktree).toBe(w1.worktree);
      expect(s.task(sub.id).worktree).toBe(wSub.worktree);
      expect(existsSync(w1.worktree)).toBe(true);
      expect(readFileSync(localFile, "utf8")).toBe("keep this work");
      rmSync(localFile);
      const ignoredFile = path.join(wSub.worktree, "local.env");
      writeFileSync(ignoredFile, "keep this local file");
      expect(() => s.deleteTask("me", "ui", sub.id)).toThrow(/file cục bộ/);
      expect((await worktreeRows()).find((row) => row.taskId === sub.id)?.blocker).toContain("file cục bộ");
      expect(existsSync(ignoredFile)).toBe(true);
      rmSync(ignoredFile);
      s.deleteTask("me", "ui", sub.id);
      expect(existsSync(wSub.worktree)).toBe(false);
      expect(existsSync(path.join(repoDir, "node_modules", "dependency"))).toBe(true);

      // 4. Duplicate branch check rejects another task using an active worktree branch
      const dup = s.createTask("me", "ui", { title: "Dup", branch: "feat/wt-1" });
      expect(() => s.ensureTaskWorktree(dup)).toThrow(/đang được checkout/);

      // 5. Stale worktree directory manually deleted is pruned & recreated cleanly
      rmSync(w2.worktree, { recursive: true, force: true });
      expect(() => s.approveTask("me", t2.id)).toThrow(/Không tìm thấy worktree Git/);
      expect((await worktreeRows()).find((row) => row.taskId === t2.id)?.blocker).toContain("Không tìm thấy worktree Git");
      const w2Again = s.ensureTaskWorktree(s.task(t2.id));
      expect(w2Again.created).toBe(true);
      expect(existsSync(w2Again.worktree)).toBe(true);

      // 6. mergeTask blocks if task's worktree still has uncommitted changes, then succeeds once clean & removes worktree
      writeFileSync(path.join(w1.worktree, "uncommitted.txt"), "dirty\n");
      expect(() => s.mergeTask("me", t1.id)).toThrow(/còn thay đổi chưa commit/);
      rmSync(path.join(w1.worktree, "uncommitted.txt"));

      const merged = s.mergeTask("me", t1.id);
      expect(merged.merged).toBe(true);
      expect(s.task(t1.id).merged).toBe(true);
      expect(s.task(t1.id).column).toBe("done");
      expect(existsSync(w1.worktree)).toBe(false);
      expect(existsSync(path.join(repoDir, "file1.txt"))).toBe(true);

      // 7. deleteTask removes remaining task worktree from disk
      s.deleteTask("me", "ui", t2.id);
      expect(existsSync(w2Again.worktree)).toBe(false);
    } finally {
      db.close();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  }, 60_000);
});
