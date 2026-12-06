import { mkdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");

function runStep(cmd: string[]): void {
  const proc = Bun.spawnSync({
    cmd,
    cwd: ROOT,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`Command failed (${proc.exitCode}): ${cmd.join(" ")}`);
  }
}

mkdirSync(path.join(ROOT, "bin"), { recursive: true });

try {
  runStep(["bunx", "vite", "build"]);
  runStep(["bun", "run", "scripts/embed-assets.ts"]);
  runStep(["bun", "build", "--compile", "src/cli/main.ts", "--outfile", "bin/duxtea-agent-task-manager"]);
} finally {
  runStep(["bun", "run", "scripts/embed-assets.ts", "--reset"]);
}
