import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright-core";
import { createApp } from "../src/server/app";
import { KanbanDB } from "../src/store/db";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (process.platform === "win32" ? [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync) : undefined);

const db = KanbanDB.open(":memory:", "tester");
db.addProject("Demo");
const store = db.project("demo");
store.joinAgent("alpha");
store.joinAgent("beta");
const task = store.createTask("tester", "ui", {
  title: "Browser handoff fixture", column: "doing", assignee: "alpha", checklist: ["One step"],
});
const app = createApp(db, { defaultProject: "demo" });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ headless: true, executablePath, timeout: 15_000 });
  const context = await browser.newContext();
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
  await observer.getByText("Chờ xác nhận bàn giao", { exact: true }).waitFor();
  assert.equal(await panel.locator("[onerror]").count(), 0, "unsafe Markdown attribute must be stripped");
  assert.equal(await heading.evaluate((element) => element === document.activeElement), true);

  await panel.getByLabel("Agent tiếp tục").selectOption("beta");
  const confirm = panel.getByRole("button", { name: "Xác nhận bàn giao", exact: true });
  assert.equal(await confirm.isEnabled(), false);
  await panel.getByLabel("Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa").check();
  await confirm.press("Enter");
  await heading.getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  await observer.getByText("Sẵn sàng tiếp tục", { exact: true }).waitFor();
  assert.equal(store.task(task.id).assignee, "beta");
  assert.equal(store.handoffs.history(task.id).length, 2);
  console.log("Browser handoff passed: keyboard, safe Markdown, explicit confirmation, focus and cross-tab SSE.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
