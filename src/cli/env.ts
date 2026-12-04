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

export function warnLegacyEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("LOCAL_KANBAN_")) {
      const next = `AGENT_KANBAN_${key.slice("LOCAL_KANBAN_".length)}`;
      console.error(`warning: ${key} is ignored since the rename; use ${next}`);
    }
  }
}

export function envOr(key: string, fallback: string): string {
  const val = process.env[key];
  return val && val.length > 0 ? val : fallback;
}
