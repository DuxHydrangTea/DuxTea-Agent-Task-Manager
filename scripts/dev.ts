const server = Bun.spawn(["bun", "--watch", "src/cli/main.ts"], {
  stdout: "inherit",
  stderr: "inherit",
});

const web = Bun.spawn(["bunx", "vite"], {
  stdout: "inherit",
  stderr: "inherit",
});

let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    server.kill();
  } catch {
    // ignore if already exited
  }
  try {
    web.kill();
  } catch {
    // ignore if already exited
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

void Promise.race([
  server.exited.then((code) => ({ name: "server", code })),
  web.exited.then((code) => ({ name: "web", code })),
]).then(({ code }) => {
  shutdown(code);
});
