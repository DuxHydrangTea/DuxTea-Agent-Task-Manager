import { readFileSync } from "node:fs";

/**
 * Loads KEY=VALUE pairs from `envPath` without overriding variables already set
 * in `process.env`. Missing file is ignored.
 */
export function loadEnvFile(envPath: string): void {
  let content: string;
  try {
    content = readFileSync(envPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }

  const lines = content.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const stripped = line.startsWith("export ") ? line.slice("export ".length) : line;
    const eq = stripped.indexOf("=");
    if (eq === -1) {
      throw new Error(`${envPath}:${idx + 1}: expected KEY=VALUE`);
    }
    const key = stripped.slice(0, eq).trim();
    if (!key) {
      throw new Error(`${envPath}:${idx + 1}: expected KEY=VALUE`);
    }
    let val = stripped.slice(eq + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  });
}

export function inheritLegacyEnv(): void {
  for (const suffix of ["CONFIG_PATH", "ADDR", "DB", "URL"]) {
    const key = `DUXTEA_AGENT_TASK_MANAGER_${suffix}`;
    const legacy = process.env[`AGENT_KANBAN_${suffix}`] ?? process.env[`LOCAL_KANBAN_${suffix}`];
    if (process.env[key] === undefined && legacy !== undefined) process.env[key] = legacy;
  }
}

export function envOr(key: string, fallback: string): string {
  const val = process.env[key];
  return val && val.length > 0 ? val : fallback;
}
