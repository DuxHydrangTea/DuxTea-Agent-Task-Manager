import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const config = mkdtempSync(path.join(os.tmpdir(), "duxtea-code-mode-"));
const binary = path.resolve("bin", process.platform === "win32" ? "duxtea-agent-task-manager.exe" : "duxtea-agent-task-manager");
const child = Bun.spawn([binary, "serve", "--addr", "127.0.0.1:0"], {
  cwd: config,
  env: { ...process.env, DUXTEA_AGENT_TASK_MANAGER_CONFIG_PATH: config },
  stdout: "pipe",
  stderr: "ignore",
});
const reader = child.stdout.getReader();
const deadline = setTimeout(() => child.kill(), 12000);
try {
  let output = "";
  let endpoint: RegExpMatchArray | null = null;
  let pairing: RegExpMatchArray | null = null;
  const decoder = new TextDecoder();
  while (!endpoint || !pairing) {
    const chunk = await reader.read();
    assert.ok(!chunk.done, "Packaged server exited before printing the endpoint and pairing code.");
    output += decoder.decode(chunk.value, { stream: true });
    endpoint = output.match(/board\s+(http:\/\/127\.0\.0\.1:\d+)\/#([\w-]+)/);
    pairing = output.match(/code mode pairing\s+([A-Za-z0-9_-]{43})(?:\r?\n)/);
  }
  const [, base, project] = endpoint;
  const root = `/api/p/${project}/code-mode`;
  async function send(route: string, body: object, headers: Record<string, string> = {}) {
    const response = await fetch(base + route, { method: "POST", signal: AbortSignal.timeout(6000),
      headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    assert.ok(response.ok, `${route} returned ${response.status}.`);
    return response.json();
  }
  await send(`/mcp?project=${project}&agent=probe`, { jsonrpc: "2.0", id: 1, method: "tools/list" },
    { accept: "application/json, text/event-stream" });
  const { token: session } = await send(`${root}/pair`, { code: pairing[1] }, { origin: base });
  const operator = { origin: base, authorization: `Bearer ${session}` };
  await send(`${root}/settings`, { enabled: true }, operator);
  const { token } = await send(`${root}/credentials`, { agent: "probe", scopes: ["read"], ttlMinutes: 5 }, operator);
  const run = await send(`${root}/runs`, {
    requestId: crypto.randomUUID(), mode: "read", sdkVersion: "1", code: "() => duxtea.board.overview().project.id",
  }, { authorization: `Bearer ${token}` });
  assert.equal(run.status, "succeeded", JSON.stringify(run.error));
  assert.equal(run.result, project);
  console.log("Packaged CLI: authenticated HTTP run executed in the embedded QuickJS worker.");
} finally {
  clearTimeout(deadline);
  child.kill();
  await child.exited;
}
