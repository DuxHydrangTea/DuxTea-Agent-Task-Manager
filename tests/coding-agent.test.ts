import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app";
import type { AgentTaskStatus } from "../src/shared/types";
import { TaskManagerDB } from "../src/store/db";

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd });
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

const call = (name: string, args: object, id = name) => ({
  id, type: "function", function: { name, arguments: JSON.stringify(args) },
});

test("DeepSeek agent reads task context, edits and tests only in its worktree and submits for review", async () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), "duxtea-deepseek-"));
  const db = TaskManagerDB.open(":memory:", "tester");
  const key = "fake-agent-key";
  const original = "export const answer = 2;\r\n";
  const fixed = "export const answer = 4;\r\n";
  const requests: Array<{ role: string; content?: string; tool_call_id?: string }[]> = [];
  const local = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      if (request.headers.get("Authorization") !== "Bearer " + key ||
        new URL(request.url).pathname !== "/v1/chat/completions") return new Response(null, { status: 401 });
      const data = await request.json() as { model: string; messages: typeof requests[number] };
      if (data.model !== "fake-model") return new Response(null, { status: 404 });
      requests.push(data.messages);
      const response = (message: object) => Response.json({ choices: [{ message }] });
      switch (requests.length) {
        case 1:
          return response({ tool_calls: [
            call("search_text", { query: "answer", filter: "answer.ts" }),
            call("read_file", { path: "answer.ts" }),
            call("read_file", { path: "../answer.ts" }, "traversal"),
            call("read_file", { path: ".env" }, "secret_file"),
          ] });
        case 2:
          return response({ tool_calls: [
            call("edit_file", { path: "answer.ts", old_text: "= 2;\n", new_text: "= 4;\n" }),
            call("run_tests", {}),
          ] });
        case 3:
          return response({ content: "Đã sửa đáp án thành 4." });
        case 4:
          return response({ tool_calls: [call("run_tests", {})] });
        default:
          return response({ content: "Bộ test đang lỗi." });
      }
    },
  });
  const env = { LLM_ENDPOINT: new URL("v1", local.url).href, LLM_APIKEY: key, LLM_MODEL_ID: "fake-model" };
  const previous = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  try {
    Object.assign(process.env, env);
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@duxtea.local");
    git(repo, "config", "user.name", "DuxTea Test");
    git(repo, "config", "core.autocrlf", "false");
    writeFileSync(path.join(repo, "answer.ts"), original);
    writeFileSync(path.join(repo, "AGENTS.md"), "Use the project's test script.");
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { test: "bun test" } }));
    writeFileSync(path.join(repo, "answer.test.ts"), [
      'import { expect, test } from "bun:test";',
      'import { answer } from "./answer";',
      'test("answer", () => { expect(process.env.LLM_APIKEY).toBeUndefined(); expect(answer).toBe(4); });',
    ].join("\n"));
    git(repo, "add", ".");
    git(repo, "commit", "-m", "Fixture");
    const store = db.project(db.addProject("Demo", repo).id);
    const task = store.createTask("tester", "ui", { title: "Sửa đáp án", description: "Đổi hằng số trong mã nguồn." });
    store.addComment("tester", "ui", { id: task.id, text: "Đáp án phải là 4." });
    const app = createApp(db);
    const url = (id: string) => "http://127.0.0.1/api/p/" + store.pid + "/tasks/" + id + "/agent";
    const start = (id: string) => app.request(url(id), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    const status = async (id: string) => await (await app.request(url(id))).json() as AgentTaskStatus;
    async function waitForRun(id: string) {
      for (let i = 0; i < 100; i++) {
        const { run } = await status(id);
        if (run && run.state !== "running") return run;
        await Bun.sleep(50);
      }
      throw new Error("Timed out waiting for the agent");
    }

    expect(store.meta().settings.useWorktrees).toBeFalsy();
    expect((await start(task.id)).status).toBe(202);
    expect((await start(task.id)).status).toBe(409);
    expect((await waitForRun(task.id)).state).toBe("succeeded");
    const reviewed = store.task(task.id);
    expect(reviewed.column).toBe("review");
    expect(reviewed.comments.at(-1)?.text).toContain("mã thoát 0");
    expect(reviewed.comments.at(-1)?.text).toContain("answer.ts");
    expect(readFileSync(path.join(reviewed.worktree!, "answer.ts"), "utf8")).toBe(fixed);
    expect(readFileSync(path.join(repo, "answer.ts"), "utf8")).toBe(original);
    expect(git(repo, "branch", "--show-current")).toBe("main");
    expect(requests[0]?.[1]?.content).toContain("Đổi hằng số trong mã nguồn.");
    expect(requests[0]?.[1]?.content).toContain("Đáp án phải là 4.");
    expect(requests[0]?.[1]?.content).toContain("Use the project's test script.");
    expect(requests[1]?.find((msg) => msg.tool_call_id === "search_text")?.content).toContain("answer.ts");
    expect(requests[1]?.find((msg) => msg.tool_call_id === "read_file")?.content).toContain("answer = 2;");
    for (const id of ["traversal", "secret_file"]) {
      expect(requests[1]?.find((msg) => msg.tool_call_id === id)?.content).toContain("outside the allowed worktree");
    }

    const failing = store.createTask("tester", "ui", { title: "Task cần sửa" });
    expect((await start(failing.id)).status).toBe(202);
    expect((await waitForRun(failing.id)).state).toBe("failed");
    expect(store.task(failing.id).column).toBe("doing");
    expect(store.task(failing.id).comments.at(-1)?.text).toContain("mã thoát 1");

    const human = store.createTask("tester", "ui", { title: "Task thủ công" });
    store.updateTask("tester", "ui", { id: human.id, human: true });
    expect((await start(human.id)).status).toBe(400);
    expect(store.task(human.id).worktree).toBeUndefined();
    expect(JSON.stringify(requests)).not.toContain(key);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    local.stop(true);
    db.close();
    rmSync(repo, { recursive: true, force: true });
  }
}, 30_000);
