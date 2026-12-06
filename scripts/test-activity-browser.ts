import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (process.platform === "win32" ? [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync) : undefined);

const db = TaskManagerDB.open(":memory:", "tester");
db.addProject("Demo");
db.addProject("Other");
const demo = db.project("demo");
const other = db.project("other");
demo.joinAgent("agent-demo");
db.touch("agent-demo");
const task = demo.createTask("tester", "ui", { title: "Activity browser fixture" });
other.createTask("tester", "ui", { title: "Other project fixture" });
const app = createApp(db, { defaultProject: "demo" });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: app.fetch });
const screenshots = process.env.ACTIVITY_SCREENSHOT_DIR;
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ headless: true, executablePath, timeout: 15_000 });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const observer = await context.newPage();
  for (const tab of [page, observer]) {
    tab.setDefaultTimeout(12_000);
    await tab.goto(`${server.url}#demo`);
    await tab.getByRole("button", { name: task.title, exact: true }).waitFor();
    await tab.getByRole("button", { name: "Hoạt động", exact: true }).waitFor();
  }
  assert.equal(await page.locator(".activity-panel").count(), 0);

  other.addComment("tester", "ui", { id: other.tasks()[0].id, text: "Other project activity" });
  demo.addComment("tester", "ui", { id: task.id, text: "First unread item" });
  const firstBadge = /Hoạt động, 1 mục chưa đọc/;
  await page.getByRole("button", { name: firstBadge }).waitFor();
  await observer.getByRole("button", { name: firstBadge }).waitFor();

  await page.bringToFront();
  await page.getByRole("button", { name: firstBadge }).press("Enter");
  const panel = page.getByRole("complementary", { name: "Hoạt động" });
  await panel.waitFor();
  const highlighted = panel.locator(".activity-item-unread");
  assert.equal(await highlighted.count(), 1);
  await highlighted.getByText("Mới", { exact: true }).waitFor();
  await observer.getByRole("button", { name: "Hoạt động", exact: true }).waitFor();
  assert.equal(await panel.getByRole("heading").evaluate((element) => document.activeElement === element), true);
  if (screenshots) await page.screenshot({ path: path.join(screenshots, "activity-desktop.png") });
  const rowsBefore = await panel.locator(".activity-list > li").count();
  demo.addComment("tester", "ui", { id: task.id, text: "While open" });
  await page.waitForFunction((before) => document.querySelectorAll(".activity-list > li").length > before, rowsBefore);
  await page.getByRole("button", { name: "Hoạt động", exact: true }).waitFor();
  assert.equal(await highlighted.count(), 1);
  assert.equal(await panel.locator(".activity-list > li:first-child.activity-item-unread").count(), 0);
  await panel.getByRole("heading").press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Hoạt động", exact: true }).press("Enter");
  await panel.waitFor();
  assert.equal(await highlighted.count(), 0);
  await panel.getByRole("heading").press("Escape");
  await panel.waitFor({ state: "hidden" });

  const insert = db.db.query("INSERT INTO events(project,t,who,via,action,task_id,detail) VALUES (?,?,?,?,?,?,?)");
  db.db.transaction(() => {
    for (let i = 0; i < 105; i++) insert.run("demo", Date.now(), "tester", "ui", "updated", task.id, `fixture-${i}`);
  })();
  db.publish("demo", demo.events(1)[0]);
  const cappedBadge = page.getByRole("button", { name: "Hoạt động, 105 mục chưa đọc" });
  await cappedBadge.getByText("99+", { exact: true }).waitFor();
  if (screenshots) await page.screenshot({ path: path.join(screenshots, "activity-badge.png") });
  await page.reload();
  await cappedBadge.waitFor();
  await page.setViewportSize({ width: 390, height: 730 });
  await page.bringToFront();
  await cappedBadge.press("Enter");
  await panel.waitFor();
  const bounds = await panel.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0);
  assert.equal(await panel.locator(".activity-list > li").count(), 60);
  assert.equal(await highlighted.count(), 60);
  if (screenshots) await page.screenshot({ path: path.join(screenshots, "activity-mobile.png") });
  await panel.getByRole("button", { name: /fixture-104/ }).press("Enter");
  await page.locator("#task-drawer-title").waitFor();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#task-drawer-title").inputValue(), task.title);
  await page.keyboard.press("Escape");

  await context.setOffline(true);
  demo.addComment("tester", "ui", { id: task.id, text: "While disconnected" });
  await context.setOffline(false);
  await page.getByRole("button", { name: firstBadge }).waitFor();
  await page.evaluate(() => { location.hash = "#other"; });
  await page.getByRole("button", { name: "Other project fixture", exact: true }).waitFor();
  await page.getByRole("button", { name: "Hoạt động", exact: true }).waitFor();
  await page.evaluate(() => { location.hash = "#demo"; });
  await page.getByRole("button", { name: firstBadge }).waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: /Cài đặt/ }).click();
  const settings = page.getByRole("complementary", { name: "Cài đặt" });
  await settings.getByRole("button", { name: "Kết nối MCP" }).click();
  const endpoint = await settings.getByLabel("Endpoint của demo").inputValue();
  assert.ok(endpoint.includes("project=demo"));
  await settings.getByText("Agent và trạng thái kết nối", { exact: true }).waitFor();
  await settings.getByText(/Đang hoạt động/).first().waitFor();
  demo.saveMembers("tester", demo.meta().members.filter((member) => !member.agent));
  await settings.getByText("Chưa có agent nào.", { exact: true }).waitFor();
  console.log("Activity browser checks passed: badges, tab sync, reload, project switch, offline recovery, keyboard, mobile and MCP settings.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
