import { randomUUID } from "node:crypto";

export type TestMode = "script" | "suite";
export type TestOutput = (channel: "stdout" | "stderr", text: string, complete: boolean) => void;
export interface TestResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface AgentTestRunner {
  command(mode: TestMode): string;
  run(mode: TestMode, snapshot: Uint8Array, signal: AbortSignal, onOutput: TestOutput): Promise<TestResult>;
}

const DEFAULT_IMAGE = "docker.io/oven/bun:1.4.0-alpine";
const HOST_ENV = /^(?:path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|userprofile|appdata|localappdata|xdg_config_home|xdg_runtime_dir|lang|lc_.*)$/i;
const MAX_LOG = 12_000;

// The image may supply trusted dependencies in /opt/duxtea/node_modules.
// The snapshot is data on stdin. The sandbox has no host volumes attached.
const bootstrap = `
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
for (const file of await Bun.stdin.json()) {
  mkdirSync(dirname(file.path), { recursive: true });
  writeFileSync(file.path, Buffer.from(file.content, "base64"), { flag: "wx", mode: file.executable ? 0o755 : 0o644 });
}
if (existsSync("/opt/duxtea/node_modules")) symlinkSync("/opt/duxtea/node_modules", "node_modules", "dir");
const args = process.env.DUXTEA_TEST_MODE === "script" ? ["run", "test"] : ["test"];
const child = Bun.spawn(["bun", "--no-env-file", ...args], { stdin: "ignore", stdout: "inherit", stderr: "inherit" });
process.exit(await child.exited);
`;

async function collect(
  stream: ReadableStream<Uint8Array>, signal: AbortSignal, onUpdate: (text: string, complete: boolean) => void,
): Promise<string> {
  const reader = stream.getReader();
  const stop = () => { void reader.cancel().catch(() => {}); };
  let text = "";
  let truncated = false;
  const decoder = new TextDecoder();
  const display = () => (truncated ? "[Earlier output truncated]\n" : "") + text;
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > MAX_LOG) {
        truncated = true;
        text = text.slice(-MAX_LOG);
      }
      onUpdate(display(), false);
    }
    text += decoder.decode();
    onUpdate(display(), true);
    return display();
  } finally {
    signal.removeEventListener("abort", stop);
    reader.releaseLock();
  }
}

export const podmanTestRunner: AgentTestRunner = {
  command(mode) {
    return "Podman · bun --no-env-file " + (mode === "script" ? "run test" : "test");
  },
  async run(mode, snapshot, sessionSignal, onOutput) {
    const podman = Bun.which("podman");
    if (!podman) throw new Error("Cần cài Podman để chạy test cách ly.");
    const image = process.env.DUXTEA_AGENT_TEST_IMAGE?.trim() || DEFAULT_IMAGE;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:/@-]*$/.test(image)) throw new Error("DUXTEA_AGENT_TEST_IMAGE không hợp lệ.");
    const name = "duxtea-agent-test-" + randomUUID();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => HOST_ENV.test(key) && value !== undefined));
    const control = (args: string[]) => Bun.spawn([podman, ...args], {
      env, stdin: "ignore", stdout: "ignore", stderr: "pipe",
      signal: AbortSignal.timeout(15_000), killSignal: "SIGKILL",
    });
    sessionSignal.throwIfAborted();
    let created = false;
    try {
      const create = control([
        "create", "--name", name, "--interactive", "--pull=never", "--network=none", "--read-only",
        "--image-volume=ignore", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=65532:65532",
        "--memory=768m", "--cpus=1.5", "--pids-limit=128", "--timeout=90",
        "--tmpfs=/work:rw,nosuid,nodev,size=160m,mode=1777", "--workdir=/work",
        "--env=HOME=/tmp", "--env=DUXTEA_TEST_MODE=" + mode, "--entrypoint=bun", image, "-e", bootstrap,
      ]);
      const [exit, error] = await Promise.all([create.exited, new Response(create.stderr).text()]);
      created = exit === 0;
      if (!created) throw new Error("Không tạo được container kiểm thử. Kiểm tra Podman và image " + image + ". " + error.trim().slice(0, 500));
      sessionSignal.throwIfAborted();

      const timeout = AbortSignal.timeout(90_000);
      const signal = AbortSignal.any([sessionSignal, timeout]);
      const proc = Bun.spawn([podman, "start", "--attach", "--interactive", name], {
        env, stdin: snapshot, stdout: "pipe", stderr: "pipe", signal, killSignal: "SIGKILL",
      });
      const [exitCode, stdout, stderr] = await Promise.all([
        proc.exited,
        collect(proc.stdout, signal, (text, complete) => onOutput("stdout", text, complete)),
        collect(proc.stderr, signal, (text, complete) => onOutput("stderr", text, complete)),
      ]);
      sessionSignal.throwIfAborted();
      return { exitCode, stdout, stderr, timedOut: timeout.aborted };
    } finally {
      // Removing the container terminates its process tree, including children of Bun.
      const cleanup = control(["rm", "--force", "--ignore", "--time", "0", name]);
      const [exit, error] = await Promise.all([cleanup.exited, new Response(cleanup.stderr).text()]);
      if (created && exit !== 0) throw new Error("Không dọn được container kiểm thử " + name + ". " + error.trim().slice(0, 300));
    }
  },
};
