import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app";
import type { ProjectChatPage, ProjectChatTurn } from "../src/shared/types";
import { TaskManagerDB } from "../src/store/db";

test("project chat persists proposals and creates detailed tasks once, only after approval", async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "duxtea-chat-"));
  const file = path.join(directory, "board.db");
  let db = TaskManagerDB.open(file, "tester");
  const key = "chat-fixture-credential";
  const discussion = Promise.withResolvers<void>();
  const requests: Array<{
    tools?: unknown[];
    tool_choice?: string;
    messages: Array<{ role: string; content: string | null }>;
  }> = [];
  const provider = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== "Bearer " + key) return new Response(null, { status: 401 });
      const data = await req.json() as typeof requests[number];
      requests.push(data);
      const latest = data.messages.at(-1);
      const response = (message: object) => Response.json({ choices: [{ message }] });
      if (latest?.role === "tool") {
        if (data.messages.some((msg) => msg.content === "Tạo task bị ngắt sau khi lưu")) {
          return new Response(null, { status: 503 });
        }
        return response({ content: "Mình đã tạo task trên bảng." });
      }
      if (latest?.content === "Chỉ trao đổi: tôi cần bộ lọc.") {
        await discussion.promise;
        return response({ content: "Bạn muốn lọc theo người hay nhãn?" });
      }
      if (latest?.content === "Nội dung riêng của dự án B") {
        return response({ content: "Đã hiểu yêu cầu của dự án B." });
      }
      return response({ tool_calls: [{
        type: "function", id: "create", function: {
          name: "propose_tasks",
          arguments: JSON.stringify({ tasks: [{
            title: "Thêm bộ lọc người phụ trách",
            description: "Đặt bộ lọc cạnh thanh tìm kiếm.",
            acceptance: ["Có thể chọn một người phụ trách.", "Có lựa chọn Chưa giao."],
            checklist: ["Thêm lựa chọn người phụ trách", "Kiểm tra kết quả lọc"],
          }], ...(latest?.content === "Tạo task ở dự án khác" ? { project: "beta" } : {}) }),
        },
      }] });
    },
  });
  const env = { LLM_ENDPOINT: provider.url.href, LLM_APIKEY: key, LLM_MODEL_ID: "chat-fixture" };
  const originalEnv = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  try {
    Object.assign(process.env, env);
    const alpha = db.addProject("Alpha", "").id;
    const beta = db.addProject("Beta", "").id;
    let app = createApp(db);
    const url = (project: string) => "http://127.0.0.1/api/p/" + project + "/chat";
    function send(project: string, message: string, requestId = randomUUID()) {
      return app.request(url(project), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, message }),
      });
    }
    const history = async (project: string) => await (await app.request(url(project))).json() as ProjectChatPage;
    const approve = (project: string, requestId: string) => app.request(url(project) + "/" + requestId + "/approve", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    async function settled(project: string): Promise<ProjectChatTurn> {
      for (let i = 0; i < 160; i++) {
        const latest = (await history(project)).turns.at(-1);
        if (latest && latest.state !== "pending") return latest;
        await Bun.sleep(25);
      }
      throw new Error("Chat response did not settle");
    }

    const discussionId = randomUUID();
    const topic = "Chỉ trao đổi: tôi cần bộ lọc.";
    expect((await send(alpha, topic, discussionId)).status).toBe(202);
    expect((await send(alpha, topic, discussionId)).status).toBe(202);
    expect((await send(alpha, "Tạo thêm task khác")).status).toBe(409);
    discussion.resolve();
    expect((await settled(alpha)).reply).toBe("Bạn muốn lọc theo người hay nhãn?");
    expect(db.project(alpha).tasks()).toHaveLength(0);

    const createId = randomUUID();
    const request = "Tạo task cho bộ lọc theo người phụ trách";
    expect((await send(alpha, request, createId)).status).toBe(202);
    const proposed = await settled(alpha);
    expect(proposed.proposals).toHaveLength(1);
    expect(proposed.tasks).toHaveLength(0);
    expect(db.project(alpha).tasks()).toHaveLength(0);
    expect((await approve(beta, createId)).status).toBe(409);
    const approved = await approve(alpha, createId);
    expect(approved.status).toBe(200);
    const created = await approved.json() as ProjectChatTurn;
    expect(created.state).toBe("complete");
    expect(created.tasks).toHaveLength(1);
    const card = db.project(alpha).task(created.tasks[0]!.id);
    expect(card).toMatchObject({ column: "todo", title: "Thêm bộ lọc người phụ trách" });
    expect(card.description).toContain("## Tiêu chí hoàn thành\n\n- Có thể chọn một người phụ trách.");
    expect(card.checklist.map((item) => item.text)).toEqual(["Thêm lựa chọn người phụ trách", "Kiểm tra kết quả lọc"]);
    expect(card.assignee).toBeUndefined();
    expect(card.worktree).toBeUndefined();
    expect(requests[1]?.messages.some((msg) => msg.content === "Bạn muốn lọc theo người hay nhãn?")).toBeTrue();
    expect(requests[2]?.tool_choice).toBe("none");
    expect((await send(alpha, request, createId)).status).toBe(200);
    expect(await (await approve(alpha, createId)).json()).toEqual(created);
    expect((await send(alpha, "Nội dung khác", createId)).status).toBe(409);
    expect(db.project(alpha).tasks()).toHaveLength(1);

    expect((await send(beta, "Nội dung riêng của dự án B", createId)).status).toBe(202);
    expect((await settled(beta)).tasks).toHaveLength(0);
    expect(JSON.stringify(requests[3])).not.toContain("Chỉ trao đổi");
    expect(db.project(beta).tasks()).toHaveLength(0);

    expect((await send(alpha, "Tạo task ở dự án khác")).status).toBe(202);
    expect((await settled(alpha)).state).toBe("failed");
    expect(db.project(alpha).tasks()).toHaveLength(1);
    expect(db.project(beta).tasks()).toHaveLength(0);

    const interrupted = "Tạo task bị ngắt sau khi lưu";
    const interruptedId = randomUUID();
    expect((await send(alpha, interrupted, interruptedId)).status).toBe(202);
    const afterTool = await settled(alpha);
    expect(afterTool.state).toBe("failed");
    expect(afterTool.proposals).toHaveLength(1);
    expect(afterTool.tasks).toHaveLength(0);
    expect(afterTool.error).toContain("503");
    const beforeReplay = requests.length;
    expect((await send(alpha, interrupted, interruptedId)).status).toBe(200);
    expect(requests).toHaveLength(beforeReplay);
    expect(db.project(alpha).tasks()).toHaveLength(1);

    db.close();
    db = TaskManagerDB.open(file, "tester");
    app = createApp(db);
    expect((await history(alpha)).turns.at(-1)?.proposals).toHaveLength(1);
    expect((await approve(alpha, interruptedId)).status).toBe(200);
    expect(db.project(alpha).tasks()).toHaveLength(2);
    expect((await history(alpha)).turns.map((turn) => turn.tasks.length)).toEqual([0, 1, 0, 1]);
    expect((await history(beta)).turns.map((turn) => turn.message)).toEqual(["Nội dung riêng của dự án B"]);
    db.removeProject(beta);
    const reused = db.addProject("Beta", "").id;
    expect(reused).toBe(beta);
    expect((await history(reused)).turns).toEqual([]);
    expect(JSON.stringify(requests)).not.toContain(key);
  } finally {
    discussion.resolve();
    provider.stop(true);
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
