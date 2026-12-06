import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (process.platform === "win32" ? [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync) : undefined);

const repo = mkdtempSync(path.join(os.tmpdir(), "duxtea bàn giao-"));
function git(...args: string[]): string {
  const proc = Bun.spawnSync(["git", ...args], { cwd: repo });
  assert.equal(proc.exitCode, 0, proc.stderr.toString());
  return proc.stdout.toString().trim();
}
git("init", "-b", "main");
git("config", "user.name", "Handoff browser");
git("config", "user.email", "handoff@example.invalid");
git("commit", "--allow-empty", "-m", "Start browser fixture");
const remote = path.join(repo, ".git", "sync-fixture.git");
git("init", "--bare", "-b", "main", remote);
git("remote", "add", "origin", remote);
git("push", "-u", "origin", "main");
const db = TaskManagerDB.open(":memory:", "tester");
db.addProject("Demo", repo);
const store = db.project("demo");
store.joinAgent("alpha");
store.joinAgent("beta");
store.saveSettings("tester", { ...store.meta().settings, allowMergeToBase: true });
const task = store.createTask("tester", "ui", {
  title: "Browser handoff fixture", column: "doing", assignee: "alpha", checklist: ["One step"],
});
const normal = store.createTask("tester", "ui", {
  title: "Worktree handoff fixture", column: "doing", assignee: "alpha", branch: "handoff-browser", checklist: ["Unfinished draft"],
});
const { worktree } = store.ensureTaskWorktree(normal);
const draft = path.join(worktree, "draft.txt");
writeFileSync(draft, "Keep this uncommitted.");
const app = createApp(db, { defaultProject: "demo" });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
async function mcp(agent: string, name: string, args: object) {
  const url = new URL("/mcp", server.url);
  url.search = new URLSearchParams({ agent, project: "demo" }).toString();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(!data.error && !data.result?.isError, JSON.stringify(data));
  return data.result.structuredContent;
}
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ headless: true, executablePath, timeout: 15_000 });
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const observer = await context.newPage();
  page.on("pageerror", (error) => console.error("Browser error:", error.message));
  page.setDefaultTimeout(10_000);
  observer.setDefaultTimeout(10_000);
  await Promise.all([page.goto(`${server.url}#demo`), observer.goto(`${server.url}#demo`)]);

  const card = page.locator(`[data-task-id="${task.id}"]`);
  await card.getByRole("button", { name: task.title }).press("Enter");
  const panel = page.locator(".handoff-panel");
  const heading = panel.locator(":scope > summary");
  try {
    await heading.press("Enter");
  } catch (err) {
    console.error("Browser drawer:", (await page.locator(".drawer.open").allTextContents()).map((text) => text.slice(0, 300)));
    throw err;
  }
  await panel.getByLabel("Lý do gián đoạn và ghi chú").fill("Phiên bị ngắt <img src=x onerror=alert(1)>");
  await panel.getByRole("button", { name: "Bàn giao khi agent gián đoạn" }).press("Enter");
  await heading.getByText("Chờ xác nhận bàn giao", { exact: true }).waitFor();
  await observer.locator(`[data-task-id="${task.id}"]`).getByText("Chờ xác nhận bàn giao", { exact: true }).waitFor();
  assert.equal(await panel.locator("[onerror]").count(), 0, "unsafe Markdown attribute must be stripped");
  assert.equal(await heading.evaluate((element) => element === document.activeElement), true);

  await panel.getByLabel("Agent tiếp tục").selectOption("beta");
  const confirm = panel.getByRole("button", { name: "Xác nhận bàn giao", exact: true });
  assert.equal(await confirm.isEnabled(), false);
  await panel.getByLabel("Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa").check();
  await confirm.press("Enter");
  await heading.getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  await observer.locator(`[data-task-id="${task.id}"]`).getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  assert.equal(store.task(task.id).assignee, "beta");
  assert.equal(store.handoffs.history(task.id).length, 2);
  const opened = await mcp("alpha", "prepare_handoff", {
    id: normal.id, expectedRevision: 0, requestId: randomUUID(), note: "Continue the worktree draft", target: "beta",
  });
  assert.equal(opened.snapshot.git.dirty, true);
  await page.reload();
  await page.locator(`[data-task-id="${normal.id}"]`).getByRole("button", { name: normal.title }).press("Enter");
  await panel.getByText("Worktree có thay đổi chưa commit.", { exact: true }).waitFor();
  assert.equal(await panel.getByLabel("Đường dẫn worktree").inputValue(), worktree);
  await panel.getByRole("button", { name: "Sao chép", exact: true }).click();
  await page.waitForFunction(async (expected) => await navigator.clipboard.readText() === expected, worktree);

  const stale = await context.newPage();
  stale.setDefaultTimeout(10_000);
  await stale.route("**/api/events", (route) => route.abort());
  await stale.goto(`${server.url}#demo/${normal.id}`);
  const stalePanel = stale.locator(".handoff-panel");
  await stalePanel.getByLabel("Agent tiếp tục").selectOption("alpha");
  await stalePanel.getByLabel("Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa").check();
  await panel.getByLabel("Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa").check();
  await panel.getByRole("button", { name: "Xác nhận bàn giao", exact: true }).press("Enter");
  await heading.getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  await stalePanel.getByRole("button", { name: "Xác nhận bàn giao", exact: true }).press("Enter");
  await stalePanel.getByText("Phiên bản bàn giao đã thay đổi.", { exact: true }).waitFor();
  await stalePanel.locator(":scope > summary").getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  assert.equal(store.task(normal.id).assignee, "beta");
  await stale.close();
  const token = randomBytes(32).toString("base64url");
  const resumed = await mcp("beta", "resume_task", { id: normal.id, expectedRevision: 2, requestId: randomUUID(), token });
  assert.equal(resumed.git.path, worktree);
  assert.equal(readFileSync(draft, "utf8"), "Keep this uncommitted.");
  await mcp("beta", "finish_task", {
    id: normal.id, requestId: randomUUID(), summary: "Work verified",
    leases: [{ id: normal.id, expectedRevision: 3, token }],
  });
  await heading.getByText("Đã rời luồng thực thi", { exact: true }).waitFor();
  assert.equal(store.task(normal.id).column, "review");
  assert.equal(readFileSync(draft, "utf8"), "Keep this uncommitted.");
  const drawerTop = page.locator(".drawer.open .d-top");
  await drawerTop.getByRole("button", { name: "Duyệt", exact: true }).click();
  const merge = drawerTop.getByRole("button", { name: "Merge", exact: true });
  await merge.waitFor();
  assert.equal(store.task(normal.id).column, "pending_merge");
  await merge.click();
  await page.getByText(/Đã merge thành công/).waitFor();
  assert.equal(store.task(normal.id).column, "done");
  assert.equal(store.task(normal.id).merged, true);
  assert.equal(readFileSync(path.join(repo, "draft.txt"), "utf8"), "Keep this uncommitted.");
  await drawerTop.getByTitle("Đóng").click();
  const originalRemote = git("--git-dir", remote, "rev-parse", "main");
  const sync = page.getByRole("button", { name: "Sync main", exact: true });
  await sync.click();
  const push = page.getByRole("dialog", { name: "Sync main", exact: true });
  await push.getByText(/1 commit sẽ được push từ main lên origin\/main/).waitFor();
  await push.getByRole("button", { name: "Hủy", exact: true }).click();
  assert.equal(git("--git-dir", remote, "rev-parse", "main"), originalRemote);
  await sync.click();
  await push.getByRole("button", { name: "Push lên Git", exact: true }).click();
  await page.getByText("Đã push 1 commit lên origin/main.", { exact: true }).waitFor();
  assert.equal(git("--git-dir", remote, "rev-parse", "main"), git("rev-parse", "main"));
  console.log("Browser workflow passed: recovery, SSE, worktree, review, merge, push preview, cancel and confirmed local-remote push.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
  rmSync(repo, { recursive: true, force: true });
}
