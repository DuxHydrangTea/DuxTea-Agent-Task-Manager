import { expect, test } from "bun:test";
import { runCode } from "../src/code-mode/runner";

const empty = () => null;

test("Code Mode runs JavaScript with only granted Kanban capabilities", async () => {
  expect(await runCode(`async () => {
    const values = await kanban.tasks.list({ limit: 2 });
    return [values.reduce((a, b) => a + b, 0),
      typeof process, typeof Bun, typeof fetch, typeof require, typeof kanban.draft];
  }`, ["tasks.list"], (name, args) => {
    expect(name).toBe("tasks.list");
    expect(args).toEqual({ limit: 2 });
    return [1, 2];
  })).toEqual([3, "undefined", "undefined", "undefined", "undefined", "undefined"]);
});

test("Code Mode bounds CPU, calls, and output", async () => {
  await expect(runCode("() => { while (true) {} }", [], empty)).rejects.toMatchObject({ code: "TIMEOUT" });
  await expect(runCode("() => 'x'.repeat(33000)", [], empty)).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
  await expect(runCode("() => { for(let i=0;i<17;i++) kanban.tasks.list(); return 0 }", ["tasks.list"], empty))
    .rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
});

test("Code Mode cancellation stops waiting for a capability", async () => {
  const controller = new AbortController();
  const promise = runCode("() => kanban.tasks.list()", ["tasks.list"], () => {
    controller.abort();
    return new Promise(() => {});
  }, controller.signal);
  await expect(promise).rejects.toMatchObject({ code: "CANCELED" });
});
