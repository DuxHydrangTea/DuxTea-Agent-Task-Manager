export const mcpDiagnosticStages = ["health", "initialize", "tools"] as const;

export type McpDiagnosticStage = (typeof mcpDiagnosticStages)[number];
export type McpDiagnosticResult = { ok: boolean; detail: string };

export function mcpDiagnosticURL(origin: string, project: string, agent: string): URL {
  const url = new URL("/mcp", origin);
  url.search = new URLSearchParams({ agent, project }).toString();
  return url;
}

export async function runMcpDiagnostics(
  endpoint: URL,
  signal: AbortSignal,
  report: (stage: McpDiagnosticStage, result: McpDiagnosticResult) => void,
  request: (url: URL, init?: RequestInit) => Promise<Response> = fetch,
): Promise<void> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });

  async function rpc(method: string, id?: number, params?: object) {
    const response = await request(endpoint, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({ jsonrpc: "2.0", method, id, params }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error?.message ?? body?.error ?? `HTTP ${response.status}`);
    }
    if (id === undefined) return;

    // DuxTea's Streamable HTTP endpoint returns JSON for request messages.
    const message = await response.json();
    if (message.error) throw new Error(message.error.message);
    if (message.id !== id || message.jsonrpc !== "2.0" || !message.result) {
      throw new Error("Phản hồi JSON-RPC không hợp lệ.");
    }
    return { result: message.result, session: response.headers.get("MCP-Session-Id") };
  }

  let stage: McpDiagnosticStage = "health";
  try {
    const health = await request(new URL("/api/health", endpoint), { signal });
    if (!health.ok) throw new Error(`HTTP ${health.status}`);
    const backend = await health.json();
    if (backend.ok !== true || backend.name !== "duxtea-agent-task-manager") throw new Error("Phản hồi backend không hợp lệ.");
    report(stage, { ok: true, detail: "Backend DuxTea đang phản hồi." });

    stage = "initialize";
    const init = await rpc("initialize", 1, {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "duxtea-board", version: "1.0.0" },
    });
    if (typeof init?.result.protocolVersion !== "string" || !init.result.serverInfo?.name) {
      throw new Error("Thiếu phiên bản giao thức hoặc tên MCP server.");
    }
    headers.set("MCP-Protocol-Version", init.result.protocolVersion);
    if (init.session) headers.set("MCP-Session-Id", init.session);
    await rpc("notifications/initialized");
    report(stage, { ok: true, detail: `${init.result.serverInfo.name} · MCP ${init.result.protocolVersion}` });

    stage = "tools";
    const list = await rpc("tools/list", 2);
    const tools = list?.result.tools;
    if (!Array.isArray(tools) || !tools.some((tool) => tool?.name === "get_board")) {
      throw new Error("Danh sách công cụ thiếu get_board.");
    }
    report(stage, { ok: true, detail: `${tools.length} công cụ · có get_board` });
  } catch (err) {
    report(stage, { ok: false, detail: err instanceof Error ? err.message : "Không thể kết nối." });
  }
}
