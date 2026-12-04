import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app";
import { KanbanDB } from "../store/db";

interface AddrParts {
  hostname: string;
  port: number;
}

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

function readFlag(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === `--${name}` && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return undefined;
}

function defaultConfigDir(): string {
  const envDir = process.env.AGENT_KANBAN_CONFIG_PATH;
  if (envDir) return path.resolve(envDir);
  if (process.platform === "win32" && process.env.APPDATA) {
    return path.join(process.env.APPDATA, "kanban");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "kanban");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "kanban");
}

function currentProjectInfo(): { dir: string; name: string } {
  const cwd = process.cwd();
  const proc = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
    cwd,
    stdout: "pipe",
    stderr: "ignore",
  });
  const dir = proc.exitCode === 0 ? proc.stdout.toString().trim() || cwd : cwd;
  return { dir, name: path.basename(dir) || "project" };
}

function currentUser(): string {
  try {
    return os.userInfo().username || "human";
  } catch {
    return process.env.USER || process.env.USERNAME || "human";
  }
}

function main() {
  const args = Bun.argv.slice(2);
  const rawAddr = readFlag(args, "addr") || process.env.AGENT_KANBAN_ADDR || "127.0.0.1:7777";
  const cfgDir = defaultConfigDir();
  mkdirSync(cfgDir, { recursive: true });
  const dbPath =
    readFlag(args, "db") || process.env.AGENT_KANBAN_DB || path.join(cfgDir, "kanban.db");
  mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });

  const db = KanbanDB.open(dbPath, currentUser());
  const { dir, name } = currentProjectInfo();
  const proj = db.projectByDir(dir) ?? db.addProject(name, dir);

  const { hostname, port } = parseAddr(rawAddr);
  const app = createApp(db, {
    defaultProject: proj.id,
    version: "0.1.0",
    baseURL: `http://${hostname}:${port}`,
  });

  const server = Bun.serve({
    hostname,
    port,
    fetch: app.fetch,
  });

  console.log(`agent-kanban (bun) listening on http://${server.hostname}:${server.port}`);
}

main();
