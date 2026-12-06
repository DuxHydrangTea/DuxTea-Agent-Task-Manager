import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app";
import type { AgentTestRunner } from "../src/server/agent-test-sandbox";
import type { AgentRun, AgentTaskStatus } from "../src/shared/types";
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
  const streams: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const original = "export const answer = 2;\r\n";
  const fixed = "export const answer = 4;\r\n";
  const requests: Array<{ role: string; content?: string; tool_call_id?: string }[]> = [];
  const waitingForModel = Promise.withResolvers<void>();
  const releaseModel = Promise.withResolvers<void>();
  let testRuns = 0;
  const runner: AgentTestRunner = {
    command: () => "Podman · bun --no-env-file run test",
    async run(_mode, snapshot, signal, output) {
      const files = JSON.parse(Buffer.from(snapshot).toString()) as Array<{ path: string; content: string }>;
      expect(files.some((file) => file.path === ".env" || file.path === ".git")).toBeFalse();
      const answer = Buffer.from(files.find((file) => file.path === "answer.ts")!.content, "base64").toString();
      const attempt = ++testRuns;
      const stderr = "initial stderr <plain-text>";
      output("stdout", "initial stdout fake-agent-", false);
      output("stderr", stderr, true);
      if (attempt === 4) {
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener("abort", () => resolve(), { once: true });
        });
        signal.throwIfAborted();
      }
      await Bun.sleep(700);
      const stdout = "initial stdout fake-agent-key\ncompleted stdout\n";
      output("stdout", stdout, true);
      return { stdout, stderr, exitCode: attempt === 2 && answer === original ? 1 : 0, timedOut: false };
    },
  };
  const local = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      if (request.headers.get("Authorization") !== "Bearer " + key ||
        new URL(request.url).pathname !== "/v1/chat/completions") return new Response(null, { status: 401 });
      const data = await request.json() as { model: string; messages: typeof requests[number]; thinking: { type: string } };
      if (data.model !== "fake-model") return new Response(null, { status: 404 });
      expect(data.thinking.type).toBe("disabled");
      requests.push(data.messages);
      const response = (message: object) => Response.json({ choices: [{ message }] });
      switch (requests.length) {
        case 1:
          return response({ content: "Đang kiểm tra. " + key, tool_calls: [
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
        case 6:
        case 8:
        case 9:
          return response({ tool_calls: [call("run_tests", {})] });
        case 7:
        case 10:
          return response({ content: "Kiểm thử đã đạt." });
        case 11:
          return response({ tool_calls: [call("list_files", {}), call("run_tests", {})] });
        case 12:
          waitingForModel.resolve();
          await releaseModel.promise;
          return response({ content: "Phản hồi đến sau khi phiên đã dừng." });
        default:
          return response({ content: "Bộ test đang lỗi." });
      }
    },
  });
  const env = { LLM_ENDPOINT: new URL("v1", local.url).href, LLM_APIKEY: key, LLM_MODEL_ID: "fake-model" };
  const previous = Object.fromEntries([...Object.keys(env), "DUXTEA_AGENT_MAX_TOOL_CALLS", "DUXTEA_AGENT_MAX_MINUTES"]
    .map((name) => [name, process.env[name]]));
  try {
    Object.assign(process.env, env);
    delete process.env.DUXTEA_AGENT_MAX_TOOL_CALLS;
    delete process.env.DUXTEA_AGENT_MAX_MINUTES;
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@duxtea.local");
    git(repo, "config", "user.name", "DuxTea Test");
    git(repo, "config", "core.autocrlf", "false");
    writeFileSync(path.join(repo, "answer.ts"), original);
    writeFileSync(path.join(repo, "AGENTS.md"), "Use the project's test script.");
    writeFileSync(path.join(repo, ".env"), "FIXTURE_SECRET=fixture");
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { test: "bun test" } }));
    writeFileSync(path.join(repo, "answer.test.ts"), [
      'import { expect, test } from "bun:test";',
      'import { answer } from "./answer";',
      'test("answer", async () => {',
      '  process.stdout.write("initial stdout fake-agent-");',
      '  process.stderr.write("initial stderr <plain-text>");',
      '  await Bun.sleep(1400);',
      '  process.stdout.write("key\\ncompleted stdout\\n");',
      '  expect(process.env.LLM_APIKEY).toBeUndefined();',
      '  expect(answer).toBe(4);',
      '});',
    ].join("\n"));
    git(repo, "add", ".");
    git(repo, "commit", "-m", "Fixture");
    const store = db.project(db.addProject("Demo", repo).id);
    const task = store.createTask("tester", "ui", { title: "Sửa đáp án", description: "Đổi hằng số trong mã nguồn." });
    store.addComment("tester", "ui", { id: task.id, text: "Đáp án phải là 4." });
    const app = createApp(db, { agentTestRunner: runner });
    const url = (id: string) => "http://127.0.0.1/api/p/" + store.pid + "/tasks/" + id + "/agent";
    const start = (id: string) => app.request(url(id), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    const status = async (id: string) => await (await app.request(url(id))).json() as AgentTaskStatus;
    const stop = (id: string, startedAt: number) => app.request(url(id) + "/stop", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startedAt }),
    });
    async function subscribe(id: string) {
      const response = await app.request(url(id) + "/events", { signal: AbortSignal.timeout(20_000) });
      expect(response.headers.get("Content-Type")).toBe("text/event-stream");
      const reader = response.body!.getReader();
      streams.push(reader);
      const decoder = new TextDecoder();
      let pending = "";
      return {
        async next() {
          while (true) {
            const end = pending.indexOf("\n\n");
            if (end >= 0) {
              const frame = pending.slice(0, end);
              pending = pending.slice(end + 2);
              if (frame.startsWith("data: ")) return JSON.parse(frame.slice(6)) as AgentRun | null;
            } else {
              const { value, done } = await reader.read();
              if (done) throw new Error("Agent event stream closed");
              pending += decoder.decode(value, { stream: true });
            }
          }
        },
        close: () => reader.cancel(),
      };
    }
    async function waitForRun(id: string) {
      for (let i = 0; i < 240; i++) {
        const { run } = await status(id);
        if (run && run.state !== "running") return run;
        await Bun.sleep(50);
      }
      throw new Error("Timed out waiting for the agent");
    }

    expect(store.meta().settings.useWorktrees).toBeFalsy();
    const events = await subscribe(task.id);
    expect(await events.next()).toBeNull();
    expect((await start(task.id)).status).toBe(202);
    expect((await start(task.id)).status).toBe(409);
    const live = await (async () => {
      while (true) {
        const snapshot = await events.next();
        const testing = snapshot?.steps.find((step) => step.label === "run_tests");
        if (testing?.stdout?.includes("initial stdout") && testing.stderr?.includes("initial stderr")) return { snapshot, testing };
        if (snapshot && snapshot.state !== "running") throw new Error("No output appeared before the test finished");
      }
    })();
    expect(live.snapshot?.state).toBe("running");
    expect(live.testing.state).toBe("running");
    expect(live.testing.command).toContain("--no-env-file run test");
    expect(live.testing.stdout).not.toContain("fake-agent-");
    expect(live.snapshot?.steps.some((step) => step.kind === "model" && step.output?.includes("[đã ẩn]"))).toBeTrue();
    expect(live.snapshot?.steps.some((step) => step.state === "failed" && step.input?.includes("../answer.ts"))).toBeTrue();
    await events.close();
    const reconnected = await subscribe(task.id);
    expect((await reconnected.next())?.startedAt).toBe(live.snapshot?.startedAt);
    let last: AgentRun | null;
    do {
      last = await reconnected.next();
    } while (last?.state === "running");
    expect(last?.state).toBe("succeeded");
    await reconnected.close();
    const testStep = last?.steps.find((step) => step.label === "run_tests");
    expect(testStep?.exitCode).toBe(0);
    expect(testStep?.stdout).toContain("initial stdout [đã ẩn]");
    expect(testStep?.stdout).toContain("completed stdout");
    expect(testStep?.stderr).toContain("initial stderr <plain-text>");
    expect(JSON.stringify(last)).not.toContain(key);
    const reopened = await subscribe(task.id);
    expect(await reopened.next()).toEqual(last);
    await reopened.close();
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
    const separate = await subscribe(failing.id);
    expect(await separate.next()).toBeNull();
    expect((await start(failing.id)).status).toBe(202);
    const failed = await waitForRun(failing.id);
    expect(failed.state).toBe("failed");
    expect(failed.steps.find((step) => step.label === "run_tests")).toMatchObject({ state: "failed", exitCode: 1 });
    await separate.close();
    expect(store.task(failing.id).column).toBe("doing");
    expect(store.task(failing.id).comments.at(-1)?.text).toContain("mã thoát 1");

    const unchanged = store.createTask("tester", "ui", { title: "Không có thay đổi cần bàn giao" });
    expect((await start(unchanged.id)).status).toBe(202);
    expect((await waitForRun(unchanged.id)).state).toBe("needs_review");
    expect(store.task(unchanged.id).column).toBe("doing");
    expect(store.task(unchanged.id).comments.at(-1)?.text).toContain("đã xác minh");

    const interrupted = store.createTask("tester", "ui", { title: "Dừng phiên kiểm thử" });
    const stopping = await subscribe(interrupted.id);
    expect(await stopping.next()).toBeNull();
    expect((await start(interrupted.id)).status).toBe(202);
    let active: AgentRun | null;
    do {
      active = await stopping.next();
    } while (!active?.steps.some((step) => step.label === "run_tests" && step.stdout));
    expect((await stop(interrupted.id, active.startedAt - 1)).status).toBe(409);
    expect((await stop(interrupted.id, active.startedAt)).status).toBe(202);
    const stopped = await waitForRun(interrupted.id);
    expect(stopped.state).toBe("stopped");
    expect(stopped.steps.find((step) => step.label === "run_tests")?.state).toBe("stopped");
    await stopping.close();
    const worktree = store.task(interrupted.id).worktree;
    expect((await start(interrupted.id)).status).toBe(202);
    expect((await waitForRun(interrupted.id)).state).toBe("needs_review");
    expect(store.task(interrupted.id).worktree).toBe(worktree);
    expect(requests[8]?.[1]?.content).toContain("Đã dừng theo yêu cầu");

    process.env.DUXTEA_AGENT_MAX_TOOL_CALLS = "1";
    const bounded = store.createTask("tester", "ui", { title: "Phiên có ngân sách một lượt" });
    expect((await start(bounded.id)).status).toBe(202);
    const capped = await waitForRun(bounded.id);
    expect(capped.state).toBe("stopped");
    expect(capped.steps).toHaveLength(0);
    expect(capped.detail).toContain("hết ngân sách");
    delete process.env.DUXTEA_AGENT_MAX_TOOL_CALLS;

    const waiting = store.createTask("tester", "ui", { title: "Dừng khi DeepSeek đang trả lời" });
    expect((await start(waiting.id)).status).toBe(202);
    await waitingForModel.promise;
    expect((await stop(waiting.id, (await status(waiting.id)).run!.startedAt)).status).toBe(202);
    expect((await waitForRun(waiting.id)).state).toBe("stopped");
    releaseModel.resolve();

    const human = store.createTask("tester", "ui", { title: "Task thủ công" });
    store.updateTask("tester", "ui", { id: human.id, human: true });
    expect((await start(human.id)).status).toBe(400);
    expect(store.task(human.id).worktree).toBeUndefined();
    expect(JSON.stringify(requests)).not.toContain(key);
  } finally {
    releaseModel.resolve();
    await Promise.allSettled(streams.map((stream) => stream.cancel()));
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    local.stop(true);
    db.close();
    rmSync(repo, { recursive: true, force: true });
  }
}, 65_000);
