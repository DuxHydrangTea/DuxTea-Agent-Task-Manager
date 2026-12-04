import type { MiddlewareHandler } from "hono";

/**
 * Strips optional port and IPv6 brackets from a Host header value.
 */
function extractHost(rawHost: string): string {
  const host = rawHost.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    if (end !== -1) {
      return host.slice(1, end);
    }
  }
  const colon = host.indexOf(":");
  return colon !== -1 ? host.slice(0, colon) : host;
}

/**
 * Rejects non-loopback Host headers (DNS rebinding protection) and non-JSON
 * API posts (CSRF/form protection).
 */
export const localOnly: MiddlewareHandler = async (c, next) => {
  const hostHeader = c.req.header("host") ?? "";
  if (hostHeader) {
    const hostname = extractHost(hostHeader);
    if (hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1") {
      return c.text("forbidden host", 403);
    }
  }

  if (c.req.method === "POST" && c.req.path.startsWith("/api/")) {
    const ct = c.req.header("content-type") ?? "";
    if (!ct.toLowerCase().startsWith("application/json")) {
      return c.text("content-type must be application/json", 415);
    }
  }

  await next();
};
