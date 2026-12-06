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
const db = TaskManagerDB.open(":memory:", "tester");
const demo = db.addProject("Demo");
db.project(demo.id).createTask("tester", "ui", {
  title: "Diagram theme fixture",
  description: "```mermaid\nflowchart LR\nA[First step] --> B[Next step]\n```",
});
const app = createApp(db, { defaultProject: demo.id });
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: app.fetch });
let browser: Browser | undefined;

try {
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ colorScheme: "light", viewport: { width: 390, height: 844 } });
  await page.goto(`${server.url.origin}/#${demo.id}`);
  const prompt = page.getByRole("dialog", { name: "Thêm công việc mới" });
  await page.getByRole("button", { name: /Thêm việc/ }).click();
  const input = prompt.getByRole("textbox");
  await input.fill("Keep this draft");

  type Colors = { background: string; ink: string; panel: string; text: string };
  const promptColors = () => prompt.locator(".dialog-panel").evaluate((dialog): Colors => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--panel)";
    probe.style.color = "var(--text)";
    dialog.append(probe);
    const reference = getComputedStyle(probe);
    const styles = getComputedStyle(dialog);
    const result = { background: styles.backgroundColor, ink: styles.color, panel: reference.backgroundColor, text: reference.color };
    probe.remove();
    return result;
  });
  const light = await promptColors();
  assert.equal(light.background, light.panel);
  assert.equal(light.ink, light.text);
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await promptColors();
  assert.equal(dark.background, dark.panel);
  assert.equal(dark.ink, dark.text);
  assert.notEqual(dark.background, light.background);
  assert.equal(await input.inputValue(), "Keep this draft");
  await input.press("Escape");
  await prompt.waitFor({ state: "hidden" });

  await page.getByRole("button", { name: "Diagram theme fixture" }).press("Enter");
  const expand = page.getByTitle("Phóng to sơ đồ");
  await expand.click();
  const stageNode = ".dg-stage .node rect";
  const inlineNode = ".md .mermaid .node rect";
  const diagram = page.locator(".dg-overlay");
  async function waitForThemedNode(selector: string) {
    const result = await page.waitForFunction((target) => {
      const node = document.querySelector(target);
      if (!node) return false;
      const probe = document.createElement("span");
      probe.style.color = "var(--card)";
      document.body.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      const fill = getComputedStyle(node).fill;
      return fill === expected ? fill : false;
    }, selector);
    return result.jsonValue();
  }
  const darkFill = await waitForThemedNode(stageNode);
  await diagram.getByRole("button", { name: "+", exact: true }).click();
  await diagram.getByText("125%").waitFor();
  await page.emulateMedia({ colorScheme: "light" });
  const lightFill = await waitForThemedNode(stageNode);
  assert.notEqual(lightFill, darkFill);
  await diagram.getByText("125%").waitFor();
  await diagram.getByRole("button", { name: "Đóng" }).click();
  assert.equal(await waitForThemedNode(inlineNode), lightFill);
  await expand.click();
  assert.equal(await waitForThemedNode(stageNode), lightFill);
  console.log("Popup themes: mobile dialog follows both palettes, and open and reopened diagrams match the current theme.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
