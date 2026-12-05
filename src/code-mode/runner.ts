import path from "node:path";
import { encode, FrameBuffer, RunError, RUNNER_LIMITS } from "./protocol";

export type CapabilityBroker = (name: string, args: unknown, signal: AbortSignal) => unknown | Promise<unknown>;

export async function runCode(
  code: string,
  capabilities: readonly string[],
  broker: CapabilityBroker,
  signal?: AbortSignal,
): Promise<unknown> {
  if (signal?.aborted) throw new RunError("CANCELED", "Run canceled.");
  if (typeof code !== "string" || !code.trim() || Buffer.byteLength(code) > RUNNER_LIMITS.source) {
    throw new RunError("INVALID_CODE", "Provide a JavaScript function within the source size limit.");
  }
  if (capabilities.some((name) => !/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/.test(name))) {
    throw new RunError("RUNNER_ERROR", "Invalid capability catalog.");
  }
  const compiled = /(?:\$bunfs|~bun)/i.test(import.meta.path);
  const command = compiled ? [process.execPath] : [process.execPath, path.resolve(import.meta.dir, "../cli/main.ts")];
  const child = Bun.spawn([...command, "--code-mode-runner"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    env: {},
  });
  const controller = new AbortController();
  const cancel = () => controller.abort(new RunError("CANCELED", "Run canceled."));
  signal?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new RunError("TIMEOUT", "Runner timed out.")), RUNNER_LIMITS.wallMs);
  const reader = child.stdout.getReader();
  const frames = new FrameBuffer();
  let calls = 0;
  const send = async (frame: unknown) => {
    child.stdin.write(encode(frame, RUNNER_LIMITS.frame) + "\n");
    await child.stdin.flush();
  };
  const exchange = async () => {
    await send({ code, capabilities });
    while (true) {
      controller.signal.throwIfAborted();
      const frame = frames.next();
      if (!frame) {
        const chunk = await reader.read();
        if (chunk.done) throw new RunError("RUNNER_ERROR", "Runner exited unexpectedly.");
        frames.push(chunk.value);
        continue;
      }
      if (frame.type === "result") {
        encode(frame.value, RUNNER_LIMITS.result);
        return frame.value;
      }
      if (frame.type === "error") throw new RunError(frame.code, frame.message);
      if (frame.type !== "call" || !capabilities.includes(frame.name)) {
        throw new RunError("CAPABILITY_DENIED", "Capability unavailable.");
      }
      if (++calls > RUNNER_LIMITS.calls) throw new RunError("LIMIT_EXCEEDED", "Capability call limit reached.");
      encode(frame.args, RUNNER_LIMITS.argument);
      let reply: unknown;
      try {
        const value = await broker(frame.name, frame.args, controller.signal);
        encode(value, RUNNER_LIMITS.result);
        reply = { type: "reply", ok: true, value };
      } catch (error) {
        if (error instanceof RunError && error.code === "LIMIT_EXCEEDED") throw error;
        reply = { type: "reply", ok: false, message: error instanceof RunError ? error.message : "Capability call failed." };
      }
      controller.signal.throwIfAborted();
      await send(reply);
    }
  };
  try {
    return await Promise.race([
      exchange(),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
    child.kill();
    await child.exited;
  }
}
