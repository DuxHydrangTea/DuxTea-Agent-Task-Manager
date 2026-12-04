import { createApp } from "../server/app";

interface AddrParts {
  hostname: string;
  port: number;
}

/** Parses an address string like "127.0.0.1:7777" or "[::1]:7777". */
function parseAddr(raw: string): AddrParts {
  const value = raw.trim();
  if (value.startsWith("[")) {
    const closeIdx = value.indexOf("]");
    if (closeIdx !== -1) {
      const hostname = value.slice(1, closeIdx);
      const rest = value.slice(closeIdx + 1);
      const port = rest.startsWith(":") ? Number(rest.slice(1)) : 7777;
      return { hostname, port: Number.isFinite(port) && port >= 0 ? port : 7777 };
    }
  }
  const lastColon = value.lastIndexOf(":");
  if (lastColon === -1) {
    return { hostname: value || "127.0.0.1", port: 7777 };
  }
  const hostname = value.slice(0, lastColon) || "127.0.0.1";
  const port = Number(value.slice(lastColon + 1));
  return {
    hostname,
    port: Number.isFinite(port) && port >= 0 ? port : 7777,
  };
}

function readAddrArg(args: string[]): string {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--addr" && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith("--addr=")) {
      return arg.slice("--addr=".length);
    }
  }
  return process.env.AGENT_KANBAN_ADDR || "127.0.0.1:7777";
}

function main() {
  const rawAddr = readAddrArg(Bun.argv.slice(2));
  const { hostname, port } = parseAddr(rawAddr);
  const app = createApp();

  const server = Bun.serve({
    hostname,
    port,
    fetch: app.fetch,
  });

  console.log(`agent-kanban (bun) listening on http://${server.hostname}:${server.port}`);
}

main();
