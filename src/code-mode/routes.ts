import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { CodeModeError, parse } from "./common";
import { CodeMode, runSchema, scopeSchema } from "./service";
import { lifecycleSchema } from "./lifecycle";

const root = "/api/p/:pid/code-mode";
const catalogSchema = z.object({
  name: z.string().max(100).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const settingsSchema = z.object({ enabled: z.boolean(), exclusive: z.boolean().optional() }).strict();
const credentialSchema = z.object({
  agent: z.string().trim().min(1).max(80),
  scopes: z.array(scopeSchema).min(1).max(3),
  ttlMinutes: z.number().int().min(1).max(1440),
}).strict();

function origin(c: Context) {
  if (c.req.header("origin") !== new URL(c.req.url).origin) {
    throw new CodeModeError("FORBIDDEN", 403, "A same-origin request is required.");
  }
}

async function body(c: Context) {
  try { return await c.req.json(); }
  catch { throw new CodeModeError("INVALID_REQUEST", 400, "Expected a JSON body."); }
}

function failure(c: Context, error: unknown) {
  if (error instanceof CodeModeError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
  return c.json({ error: { code: "RUNNER_UNAVAILABLE", message: "Code Mode request failed." } }, 503);
}

function mcpResult(value: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
}

export function mountCodeMode(parent: Hono, service: CodeMode) {
  const app = new Hono();
  app.onError((error, c) => failure(c, error));
  const sized = bodyLimit({ maxSize: 100 * 1024, onError: (c) =>
    c.json({ error: { code: "LIMIT_EXCEEDED", message: "Request too large." } }, 413) });
  app.use(`${root}/*`, sized);
  app.use(`${root}/*`, async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.post(`${root}/pair`, async (c) => {
    origin(c);
    const input = parse(z.object({ code: z.string().max(100) }).strict(), await body(c));
    return c.json(service.pair(input.code));
  });
  app.get(`${root}/settings`, (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    service.authorizeOperator(c.req.raw, pid);
    return c.json({ ...service.settings(pid), credentials: service.credentials(pid) });
  });
  app.post(`${root}/settings`, async (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    origin(c);
    service.authorizeOperator(c.req.raw, pid);
    const input = parse(settingsSchema, await body(c));
    return c.json(service.setSettings(pid, input.enabled, input.exclusive));
  });
  app.post(`${root}/runner-check`, async (c) => {
    origin(c);
    service.authorizeOperator(c.req.raw, service.kdb.resolveProjectId(c.req.param("pid")));
    return c.json(await service.checkRunner());
  });
  app.post(`${root}/sync-files`, (c) => {
    origin(c);
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    service.authorizeOperator(c.req.raw, pid);
    return c.json({ ok: service.kdb.reconcile(pid) });
  });
  app.post(`${root}/credentials`, async (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    origin(c);
    service.authorizeOperator(c.req.raw, pid);
    const input = parse(credentialSchema, await body(c));
    return c.json(service.issue(pid, input.agent, input.scopes, input.ttlMinutes), 201);
  });
  app.post(`${root}/credentials/:id/revoke`, (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    origin(c);
    service.authorizeOperator(c.req.raw, pid);
    service.revoke(pid, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get(`${root}/proposals`, (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    service.authorizeOperator(c.req.raw, pid);
    return c.json({ proposals: service.drafts.list(pid), runs: service.recentRuns(pid) });
  });
  app.post(`${root}/proposals/:id/decision`, async (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    origin(c);
    const operator = service.authorizeOperator(c.req.raw, pid);
    const decision = parse(z.object({
      requestId: z.string().uuid(), version: z.number().int().min(1), decision: z.enum(["approve", "reject"]),
    }).strict(), await body(c));
    return c.json(service.drafts.decide(pid, c.req.param("id"), operator, decision,
      (credentialId) => service.check(credentialId, pid, "draft")));
  });
  app.get(`${root}/capabilities`, (c) => {
    const credential = service.authorize(c.req.raw, service.kdb.resolveProjectId(c.req.param("pid")));
    const query = parse(catalogSchema, c.req.query());
    return c.json(service.catalog(credential, query.name, query.offset, query.limit));
  });
  app.post(`${root}/runs`, async (c) => {
    const credential = service.authorize(c.req.raw, service.kdb.resolveProjectId(c.req.param("pid")));
    return c.json(await service.run(credential, await body(c)));
  });
  app.get(`${root}/runs/:id`, (c) => {
    const pid = service.kdb.resolveProjectId(c.req.param("pid"));
    let agent: string | undefined;
    try { agent = service.authorize(c.req.raw, pid).agent; }
    catch (error) {
      try { service.authorizeOperator(c.req.raw, pid); }
      catch { throw error; }
    }
    return c.json(service.get(c.req.param("id"), pid, agent));
  });
  app.post(`${root}/runs/:id/cancel`, (c) => {
    const credential = service.authorize(c.req.raw, service.kdb.resolveProjectId(c.req.param("pid")));
    return c.json(service.cancel(c.req.param("id"), credential));
  });
  app.post(`${root}/lifecycle`, async (c) => {
    const credential = service.authorize(c.req.raw, service.kdb.resolveProjectId(c.req.param("pid")));
    const input = await body(c);
    return c.json(service.lifecycle.run(service.check(credential.id, credential.pid, "lifecycle"), input));
  });

  app.all("/mcp/code", sized, async (c) => {
    try {
      const credential = service.authorize(c.req.raw);
      const server = new McpServer({ name: "duxtea-code-mode", version: "1" });
      const tool = (invoke: () => Record<string, unknown> | Promise<Record<string, unknown>>) => async () => {
        try { return mcpResult(await invoke()); }
        catch (error) {
          const detail = error instanceof CodeModeError ? { code: error.code, message: error.message } :
            { code: "RUNNER_UNAVAILABLE", message: "Code Mode request failed." };
          return { ...mcpResult({ error: detail }), isError: true };
        }
      };
      server.registerTool("list_capabilities", {
        description: "List project DuxTea SDK capabilities and JSON schemas.",
        inputSchema: catalogSchema,
      }, (query) => tool(() => service.catalog(credential, query.name, query.offset, query.limit))());
      server.registerTool("run_code", {
        description: "Run a JavaScript function with the scoped DuxTea SDK. Use a UUID requestId and sdkVersion 1.",
        inputSchema: runSchema,
      }, (input) => tool(() => service.run(credential, input))());
      if (credential.scopes.includes("lifecycle")) {
        server.registerTool("task_lifecycle", {
          description: "Run start, prepareHandoff, resume or finish using DuxTea's existing task workflow.",
          inputSchema: z.object({ command: lifecycleSchema }).strict(),
        }, ({ command }) => tool(() =>
          service.lifecycle.run(service.check(credential.id, credential.pid, "lifecycle"), command))());
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);
      try { return await transport.handleRequest(c.req.raw); }
      finally { await server.close(); }
    } catch (error) { return failure(c, error); }
  });
  parent.route("/", app);
}
