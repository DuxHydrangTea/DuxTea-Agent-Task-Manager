import assert from "node:assert/strict";
import { createApp } from "../src/server/app";
import { TaskManagerDB } from "../src/store/db";
import { CodeMode } from "../src/code-mode/service";

const db = TaskManagerDB.open(":memory:", "operator");
try {
  const { id: project } = db.addProject("Benchmark");
  const store = db.project(project);
  store.joinAgent("codex");
  store.saveSettings("operator", { ...store.meta().settings, allowMergeToBase: true });
  for (let index = 0; index < 36; index++) {
    const task = store.createTask("operator", "ui", {
      title: `Prepare release item ${index + 1}`, branch: `codex/release-${index + 1}`, human: index % 9 === 0,
    });
    if (index < 27) store.moveTask("operator", "ui", { id: task.id, column: "done" });
  }
  const app = createApp(db);
  const service = new CodeMode(db);
  service.setSettings(project, true);
  const { token } = service.issue(project, "codex", ["read"], 5);

  async function tool(route: string, name: string, args: object, bearer?: string) {
    const response = await app.request(route, { method: "POST", headers: {
      accept: "application/json, text/event-stream", "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    assert.equal(response.status, 200);
    const { result, error } = await response.json();
    assert.ok(result && !result.isError, JSON.stringify(error ?? result));
    return result;
  }

  const legacy = await tool(`/mcp?project=${project}&agent=codex`, "list_tasks", { column: "pending_merge" });
  const codeMode = await tool("/mcp/code", "run_code", { requestId: crypto.randomUUID(), sdkVersion: "1", mode: "read",
    code: `() => {
      let offset = 0;
      const ids = [];
      do {
        const page = duxtea.tasks.list({ column: "pending_merge", limit: 8, offset });
        ids.push(...page.items.map(({ id }) => id));
        offset = page.nextOffset;
      } while (offset !== null);
      return { ids, count: ids.length };
    }` }, token);
  const ids = [...new Set<string>(legacy.content[0].text.match(/\bKB-\d+\b/g) ?? [])];
  const translated = codeMode.structuredContent;
  assert.equal(ids.length, 24);
  assert.deepEqual(translated.result, { ids, count: 24 });
  console.table([
    { transport: "MCP", toolCalls: 1, brokerCalls: 0, responseBytes: Buffer.byteLength(JSON.stringify(legacy)) },
    { transport: "Code Mode", toolCalls: 1, brokerCalls: translated.calls, responseBytes: Buffer.byteLength(JSON.stringify(codeMode)) },
  ]);
  console.log(`Matched ${ids.length} pending merge tasks in order on ${process.platform} with Bun ${Bun.version}.`);
} finally {
  db.close();
}
