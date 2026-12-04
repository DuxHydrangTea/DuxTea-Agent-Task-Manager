import { Hono } from "hono";

/** Creates the Hono application instance with core HTTP routes. */
export function createApp(): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => {
    return c.json({ ok: true, name: "agent-kanban", runtime: "bun" });
  });

  return app;
}
