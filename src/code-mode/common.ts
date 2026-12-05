import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ZodType } from "zod";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export { randomUUID };

export class CodeModeError extends Error {
  constructor(readonly code: string, readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503, message: string) {
    super(message);
  }
}

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new CodeModeError("INVALID_REQUEST", 400, "Invalid input for this operation.");
  return result.data;
}

export function bearer(request: Request) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}
