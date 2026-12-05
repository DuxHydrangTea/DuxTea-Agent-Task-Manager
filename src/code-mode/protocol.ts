export const RUNNER_LIMITS = {
  source: 16 * 1024,
  argument: 16 * 1024,
  result: 32 * 1024,
  frame: 192 * 1024,
  calls: 16,
  cpuMs: 1500,
  wallMs: 5000,
  memory: 32 * 1024 * 1024,
  stack: 512 * 1024,
};

export type RunErrorCode = "INVALID_CODE" | "CAPABILITY_DENIED" | "LIMIT_EXCEEDED" |
  "SCRIPT_ERROR" | "TIMEOUT" | "CANCELED" | "RUNNER_ERROR";

export class RunError extends Error {
  constructor(readonly code: RunErrorCode, message: string) {
    super(message);
    this.name = "RunError";
  }
}

export function encode(value: unknown, maxBytes: number): string {
  const json = JSON.stringify(value);
  if (json === undefined || Buffer.byteLength(json) > maxBytes) {
    throw new RunError("LIMIT_EXCEEDED", "JSON value exceeds the allowed size.");
  }
  return json;
}

export class FrameBuffer {
  private buffer = Buffer.alloc(0);

  push(chunk: Uint8Array) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
  }

  next(): any {
    const newline = this.buffer.indexOf(10);
    if ((newline < 0 ? this.buffer.length : newline) > RUNNER_LIMITS.frame) {
      throw new RunError("LIMIT_EXCEEDED", "Runner frame is too large.");
    }
    if (newline < 0) return undefined;
    const frame = JSON.parse(this.buffer.subarray(0, newline).toString("utf8"));
    this.buffer = this.buffer.subarray(newline + 1);
    return frame;
  }
}
