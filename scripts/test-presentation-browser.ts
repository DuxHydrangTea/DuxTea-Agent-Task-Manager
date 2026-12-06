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
const project = db.addProject("Demo");
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: createApp(db).fetch });
let browser: Browser | undefined;

try {
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.goto(`${server.url.origin}/#${project.id}`);
  const toggle = page.getByRole("button", { name: "Trình chiếu", exact: true });
  await toggle.click();
  const deck = page.getByRole("region", { name: "Trình chiếu" });
  const stage = deck.locator(".presentation-stage");
  const points = stage.locator(".presentation-active .presentation-points li");
  const card = stage.locator(".presentation-active .presentation-demo-card");
  await deck.getByText("Slide 1/5", { exact: true }).waitFor();
  assert.equal(await points.count(), 0);
  assert.equal(await stage.locator(".presentation-typed-word > span").first().evaluate((letter) => getComputedStyle(letter).animationName),
    "presentation-type");

  await deck.getByRole("button", { name: "Hiện thêm một ý" }).click();
  assert.equal(await points.count(), 1);
  await page.keyboard.press("ArrowRight");
  assert.equal(await points.count(), 2);
  await page.keyboard.press("Space");
  assert.equal(await points.count(), 3);
  await deck.getByText("Slide 1/5", { exact: true }).waitFor();
  const startTransition = () => page.evaluate(() => {
    document.querySelector<HTMLButtonElement>(".presentation-next")!.click();
    const stage = document.querySelector<HTMLElement>(".presentation-stage")!;
    return { direction: stage.dataset.transition,
      animation: getComputedStyle(stage.querySelector(".presentation-active")!).animationName,
      hidden: stage.querySelector(".presentation-outgoing")?.getAttribute("aria-hidden") };
  });
  assert.deepEqual(await startTransition(), { direction: "forward", animation: "presentation-drag-in", hidden: "true" });
  assert.equal(await stage.locator(".presentation-active .presentation-cursor").evaluate((cursor) => getComputedStyle(cursor).animationName),
    "presentation-drag-cursor");
  await deck.getByText("Slide 2/5", { exact: true }).waitFor();
  assert.equal(await points.count(), 0);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await stage.getAttribute("data-transition"), "backward");
  await deck.getByText("Slide 1/5", { exact: true }).waitFor();
  assert.equal(await points.count(), 3);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await points.count(), 2);
  await stage.locator(".presentation-outgoing").waitFor({ state: "detached" });

  if (await deck.getByRole("button", { name: "Toàn màn hình" }).isVisible()) {
    await deck.getByRole("button", { name: "Toàn màn hình" }).click();
    await deck.getByRole("button", { name: "Thu nhỏ" }).waitFor();
    await deck.getByRole("button", { name: "Thu nhỏ" }).click();
    await deck.getByRole("button", { name: "Toàn màn hình" }).waitFor();
  }

  const transitionNames = ["presentation-drag-in", "presentation-lift-in", "presentation-iris-in", "presentation-fold-in"];
  const pointNames = ["presentation-point-cut", "presentation-point-pull", "presentation-point-stamp",
    "presentation-point-scan", "presentation-point-unfold"];
  for (const [index, count] of [3, 4, 3, 3, 3].entries()) {
    const remaining = count - await points.count();
    for (let step = 0; step < remaining; step++) {
      await deck.getByRole("button", { name: "Hiện ý tiếp", exact: true }).click();
      if (index === 2 && step === 0) {
        await card.getByText("AK-43", { exact: true }).waitFor();
        await stage.getByRole("region", { name: /Cột Hoàn thành.*AK-43/ }).waitFor();
        assert.equal(await stage.locator(".presentation-demo-column").evaluate((column) => getComputedStyle(column).animationName),
          "presentation-column-pop");
      }
    }
    assert.equal(await points.last().locator("h2").evaluate((heading) => getComputedStyle(heading).animationName), pointNames[index]);
    if (index === 2) {
      assert.match(page.url(), /#demo$/);
      assert.equal(await deck.getByRole("button", { name: /Mở task AK-43/ }).count(), 0);
    }
    if (index < transitionNames.length) assert.equal((await startTransition()).animation, transitionNames[index]);
  }
  await deck.getByRole("button", { name: "Kết thúc" }).click();
  await deck.waitFor({ state: "hidden" });
  await toggle.click();
  await page.setViewportSize({ width: 360, height: 760 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  for (const count of [3, 4, 3, 3, 3]) {
    const remaining = count - await points.count();
    for (let step = 0; step < remaining; step++) {
      await deck.getByRole("button", { name: "Hiện ý tiếp", exact: true }).click();
    }
    assert.equal(await points.count(), count);
    assert.equal(await points.last().locator("h2").evaluate((heading) => getComputedStyle(heading).animationName), "none");
    if (count === 3 && await card.isVisible()) {
      assert.equal(await stage.locator(".presentation-demo-column").evaluate((column) => getComputedStyle(column).animationName), "none");
    }
    assert.equal(await stage.locator(".presentation-active").evaluate((slide) => slide.scrollWidth <= slide.clientWidth), true);
    const next = deck.getByRole("button", { name: "Slide tiếp", exact: true });
    if (await next.isVisible()) {
      await next.click();
      assert.equal(await stage.getAttribute("data-transition"), null);
    }
  }
  await deck.getByRole("button", { name: "Kết thúc" }).click();
  await deck.waitFor({ state: "hidden" });
  assert.equal(await toggle.evaluate((element) => element === document.activeElement), true);
  await toggle.click();
  await deck.getByText("Slide 1/5", { exact: true }).waitFor();
  assert.equal(await points.count(), 0);
  await page.keyboard.press("Escape");
  await deck.waitFor({ state: "hidden" });
  console.log("Presentation browser checks passed: click and keyboard reveal, rewind, fullscreen, mobile, reduced motion and return.");
} finally {
  await browser?.close();
  server.stop(true);
  db.close();
}
