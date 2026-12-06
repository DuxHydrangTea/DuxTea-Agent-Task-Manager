import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright-core";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  (process.platform === "win32" ? [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync) : undefined);
const db = TaskManagerDB.open(":memory:", "operator");
const demo = db.addProject("Demo");
const control = db.addProject("Control");
const store = db.project(demo.id);
store.joinAgent("codex");
const task = store.createTask("operator", "ui", { title: "Original task" });
const app = createApp(db, { defaultProject: demo.id, pairingCode: "browser-pairing" });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = server.url.origin;
const legacy = async (project?: string) => fetch(`${base}/mcp${project ? `?project=${project}` : ""}`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${base}/#${demo.id}`);
  await page.getByRole("button", { name: /Cài đặt/ }).click();
  const settings = page.getByRole("complementary", { name: "Cài đặt" });
  await settings.getByRole("button", { name: "Code Mode", exact: true }).click();
  await settings.getByLabel("Mã ghép nối").fill("browser-pairing");
  await settings.getByRole("button", { name: "Ghép nối" }).click();
  await settings.getByLabel("Bật Code Mode cho dự án").check();
  await settings.getByRole("button", { name: "Kiểm tra runner" }).click();
  await settings.getByText("Runner đã thực thi JavaScript thành công.").waitFor();
  await settings.getByLabel("Soạn đề xuất").check();
  await settings.getByRole("button", { name: "Cấp token 1 giờ" }).click();
  const issued = settings.getByLabel(/Token vừa cấp/);
  await issued.waitFor();
  const token = await issued.inputValue();
  const response = await fetch(`${base}/api/p/${demo.id}/code-mode/runs`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ requestId: crypto.randomUUID(), mode: "draft", sdkVersion: "1",
      code: `() => duxtea.draft.patchTask({ id: "${task.id}", title: "Approved through Code Mode" })` }),
  });
  assert.equal(response.status, 200);
  const run = await response.json() as { status: string; proposalId?: string };
  assert.equal(run.status, "succeeded");
  assert.ok(run.proposalId);
  assert.equal(store.task(task.id).title, "Original task");
  await settings.getByRole("button", { name: "Làm mới" }).click();
  const pending = settings.locator("summary").filter({ hasText: "Chờ duyệt" });
  try { await pending.click({ timeout: 8000 }); }
  catch (error) {
    console.error(await settings.innerText());
    throw error;
  }
  await settings.getByRole("button", { name: "Duyệt và áp dụng" }).click();
  await settings.locator("summary").filter({ hasText: "Đã áp dụng" }).waitFor();
  assert.equal(store.task(task.id).title, "Approved through Code Mode");

  await settings.getByLabel("Chỉ dùng Code Mode cho agent").check();
  await settings.getByRole("button", { name: "Làm mới" }).waitFor({ state: "visible" });
  await page.waitForFunction(async () => (await fetch("/mcp", { method: "POST" })).status === 403);
  assert.equal((await legacy(control.id)).status, 200);
  await settings.getByLabel("Chỉ dùng Code Mode cho agent").uncheck();
  const until = Date.now() + 5000;
  while ((await legacy()).status !== 200 && Date.now() < until) await Bun.sleep(50);
  assert.equal((await legacy()).status, 200);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator("body").evaluate((body) => body.scrollWidth <= window.innerWidth), true);
  console.log("Code Mode browser: pairing, runner, scoped token, approval, per-project rollout, rollback and mobile.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
