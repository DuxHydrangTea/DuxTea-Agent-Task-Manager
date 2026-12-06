import { secret } from "../code-mode/common";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app";
import { DATABASE_FILE, LEGACY_BRAND, PRODUCT_NAME, PRODUCT_SLUG } from "../shared/brand";
import type { Project } from "../shared/types";
import { bundledSkills, fetchAllSkills, installSkills } from "../skill/skill";
import { TaskManagerDB } from "../store/db";
import { envOr, inheritLegacyEnv, loadEnvFile } from "./env";

const VERSION = "0.1.0";

const USAGE = `${PRODUCT_NAME} — task boards for humans and coding agents

Usage:
  duxtea-agent-task-manager [serve] [--addr 127.0.0.1:7777] [--db FILE]
      Start the server and register the current project (git root, or this folder).
      If a server is already running, just register the project with it.
  duxtea-agent-task-manager skill sync [--global] [--dir DIR]... [--url URL]
  duxtea-agent-task-manager version

Everything lives in the config folder ($DUXTEA_AGENT_TASK_MANAGER_CONFIG_PATH, default ~/.config/duxtea-agent-task-manager):
  ${DATABASE_FILE}   every project's board
  settings.json   addr, user
  .env            environment overrides

Precedence: flags > environment variables > .env > settings.json.
`;

interface CliSettings {
  addr: string;
  user?: string;
}

interface AddrParts {
  hostname: string;
  port: number;
}

const ENV_TEMPLATE = `# duxtea-agent-task-manager configuration. Real environment variables win over this file.
# DUXTEA_AGENT_TASK_MANAGER_ADDR=127.0.0.1:7777
`;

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
    if (arg === `--${name}` && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return undefined;
}

function readMultiFlag(args: string[], name: string): string[] {
  const out: string[] = [];
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === `--${name}` && i + 1 < args.length) {
      out.push(args[++i]);
    } else if (arg.startsWith(prefix)) {
      out.push(arg.slice(prefix.length));
    }
  }
  return out;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(`--${name}`);
}

export function configDir(): string {
  inheritLegacyEnv();
  const envDir = process.env.DUXTEA_AGENT_TASK_MANAGER_CONFIG_PATH;
  const root = process.platform === "win32" && process.env.APPDATA
    ? process.env.APPDATA
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support")
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  const current = path.join(root, PRODUCT_SLUG);
  const previous = path.join(root, LEGACY_BRAND);
  const dir = envDir ? path.resolve(envDir) : !existsSync(current) && existsSync(previous) ? previous : current;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function defaultDatabasePath(dir: string): string {
  const current = path.join(dir, DATABASE_FILE);
  const previous = path.join(dir, `${LEGACY_BRAND}.db`);
  return !existsSync(current) && existsSync(previous) ? previous : current;
}

function loadSettings(dir: string): CliSettings {
  const defaults: CliSettings = { addr: "127.0.0.1:7777" };
  const file = path.join(dir, "settings.json");
  if (!existsSync(file)) {
    writeFileSync(file, `${JSON.stringify(defaults, null, 2)}\n`, { mode: 0o600 });
    return defaults;
  }
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<CliSettings>;
  return {
    addr: parsed.addr || defaults.addr,
    ...(parsed.user ? { user: parsed.user } : {}),
  };
}

function projectInfo(dir: string): { dir: string; name: string } {
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    if (pkg?.name === PRODUCT_SLUG) return { dir, name: PRODUCT_NAME };
  } catch {
    // Other registered folders may have no package manifest.
  }
  return { dir, name: path.basename(dir) || "project" };
}

function currentProjectInfo(): { dir: string; name: string } {
  let cur = process.cwd();
  while (true) {
    if (existsSync(path.join(cur, ".git"))) {
      return projectInfo(cur);
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      const wd = process.cwd();
      return projectInfo(wd);
    }
    cur = parent;
  }
}

function currentUser(): string {
  let raw = "me";
  try {
    raw = os.userInfo().username || raw;
  } catch {
    raw = process.env.USER || process.env.USERNAME || raw;
  }
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  return (cleaned || "me").slice(0, 32);
}

async function registerWithRunning(addr: string, name: string, dir: string): Promise<Project> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`http://${addr}/api/projects/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, dir }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`register project: ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as Project;
  } finally {
    clearTimeout(timer);
  }
}

async function serve(args: string[]): Promise<void> {
  const dir = configDir();
  const envPath = path.join(dir, ".env");
  if (!existsSync(envPath)) {
    writeFileSync(envPath, ENV_TEMPLATE, { mode: 0o600 });
  }
  loadEnvFile(envPath);
  inheritLegacyEnv();

  const st = loadSettings(dir);
  const rawAddr = readFlag(args, "addr") || envOr("DUXTEA_AGENT_TASK_MANAGER_ADDR", st.addr);
  const dbPath = readFlag(args, "db") || envOr("DUXTEA_AGENT_TASK_MANAGER_DB", defaultDatabasePath(dir));
  const { dir: projDir, name: projName } = currentProjectInfo();
  const { hostname, port } = parseAddr(rawAddr);

  let server: ReturnType<typeof Bun.serve> | null = null;
  let db: TaskManagerDB | null = null;
  let boundApp: ReturnType<typeof createApp> | null = null;

  try {
    server = Bun.serve({
      hostname,
      port,
      idleTimeout: 0,
      fetch: (req) => (boundApp ? boundApp.fetch(req) : new Response("starting", { status: 503 })),
    });
  } catch {
    try {
      const p = await registerWithRunning(rawAddr, projName, projDir);
      console.log(
        `duxtea-agent-task-manager is already running at http://${rawAddr}\n` +
          `  project  ${p.name} (${p.id})\n` +
          `  board    http://${rawAddr}/#${p.id}\n` +
          `  mcp      http://${rawAddr}/mcp?agent=<name>&project=${p.id}`
      );
      return;
    } catch (err) {
      throw new Error(`listen ${rawAddr}: ${(err as Error).message}`);
    }
  }

  mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  db = TaskManagerDB.open(dbPath, st.user || currentUser());
  if (projName === PRODUCT_NAME) db.migrateProductProject(projDir);
  const proj = db.addProject(projName, projDir);
  const baseURL = `http://${server.hostname}:${server.port}`;
  const pairingCode = secret();
  boundApp = createApp(db, {
    pairingCode,
    defaultProject: proj.id,
    version: VERSION,
    baseURL,
  });

  console.log(
    `${PRODUCT_NAME} ${VERSION}\n` +
      `  board    ${baseURL}/#${proj.id}\n` +
      `  project  ${proj.name} (${proj.id})\n` +
      `  mcp      ${baseURL}/mcp?agent=<name>&project=${proj.id}\n` +
      `  code mode pairing   ${pairingCode}\n` +
      `  config   ${dir}`
  );

  await new Promise<void>((resolve) => {
    const shutdown = () => {
      server?.stop(true);
      db?.close();
      resolve();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}

async function syncSkillCmd(args: string[]): Promise<void> {
  if (args.length === 0 || args[0] !== "sync") {
    throw new Error("usage: duxtea-agent-task-manager skill sync [--global] [--dir DIR]... [--url URL]");
  }
  const rest = args.slice(1);
  const globalFlag = hasFlag(rest, "global");
  let dirs = readMultiFlag(rest, "dir");
  const srcUrl = readFlag(rest, "url");

  const { files, skipped } = srcUrl ? await fetchAllSkills(srcUrl) : bundledSkills();
  for (const err of skipped) {
    console.error(`warning: ${err.message}`);
  }

  if (dirs.length === 0) {
    const base = globalFlag ? os.homedir() : process.cwd();
    dirs = [path.join(base, ".claude", "skills")];
    if (existsSync(path.join(base, ".codex"))) {
      dirs.push(path.join(base, ".codex", "skills"));
    }
    if (existsSync(path.join(base, ".agents"))) {
      dirs.push(path.join(base, ".agents", "skills"));
    }
  }

  const paths = installSkills(files, ...dirs);
  for (const p of paths) {
    console.log(`installed ${p}`);
  }
}

async function main() {
  const args = Bun.argv.slice(2);
  if (args[0] === "--code-mode-runner") {
    const { runWorker } = await import("../code-mode/worker");
    await runWorker();
    return;
  }
  let cmd = "serve";
  let rest = args;
  if (args.length > 0 && !args[0].startsWith("-")) {
    cmd = args[0];
    rest = args.slice(1);
  }

  try {
    if (cmd === "serve") {
      await serve(rest);
    } else if (cmd === "skill") {
      await syncSkillCmd(rest);
    } else if (cmd === "version") {
      console.log(VERSION);
    } else {
      process.stderr.write(USAGE);
      process.exit(2);
    }
  } catch (err) {
    console.error(`error: ${(err as Error).message}`);
    process.exit(1);
  }
}

if (import.meta.main) {
  void main();
}
