import { join } from "node:path";
import { fileURLToPath } from "node:url";

const vitePackage = import.meta.resolve("vite/package.json");
const viteCli = fileURLToPath(new URL("bin/vite.js", vitePackage));
const cwd = join(import.meta.dir, "..");
const children: Bun.Subprocess[] = [];

function start(command: string[]) {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  children.push(child);
  return child;
}

const { promise: interrupted, resolve: interrupt } = Promise.withResolvers<number>();
const stop = () => interrupt(0);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  const server = start([process.execPath, "--watch", "src/cli/main.ts"]);
  // Launch Vite directly so stopping this child also frees the dev port on Windows.
  const web = start([Bun.which("node") ?? process.execPath, viteCli]);
  process.exitCode = await Promise.race([server.exited, web.exited, interrupted]);
} finally {
  for (const child of children) child.kill();
  await Promise.allSettled(children.map((child) => child.exited));
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
