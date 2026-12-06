import { describe, expect, test } from "bun:test";
import { createApp } from "../src/server/app";

describe("GET /api/health", () => {
  test("returns ok status with bun runtime metadata", async () => {
    const app = createApp();
    const res = await app.request("http://127.0.0.1:7777/api/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      name: "duxtea-agent-task-manager",
      runtime: "bun",
    });
  });
});
