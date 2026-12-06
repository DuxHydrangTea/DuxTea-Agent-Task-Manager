import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "../src/cli/env";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kaban-env-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("loadEnvFile", () => {
  test("parses comments, export, quotes, and keeps existing env vars", () => {
    const dir = makeTempDir();
    const envPath = path.join(dir, ".env");
    writeFileSync(
      envPath,
      [
        "# a comment",
        "",
        "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_A=one",
        "export DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_B=\"two with spaces\"",
        "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_C='three'",
        "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_D=already-set",
      ].join("\n"),
      "utf8"
    );

    const saved = {
      A: process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_A,
      B: process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_B,
      C: process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_C,
      D: process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_D,
    };
    delete process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_A;
    delete process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_B;
    delete process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_C;
    process.env.DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_D = "from-env";

    try {
      loadEnvFile(envPath);
      expect(Reflect.get(process.env, "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_A")).toBe("one");
      expect(Reflect.get(process.env, "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_B")).toBe("two with spaces");
      expect(Reflect.get(process.env, "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_C")).toBe("three");
      expect(Reflect.get(process.env, "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_D")).toBe("from-env");
    } finally {
      for (const [suffix, key] of [
        ["A", "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_A"],
        ["B", "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_B"],
        ["C", "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_C"],
        ["D", "DUXTEA_AGENT_TASK_MANAGER_ENV_TEST_D"],
      ] as const) {
        if (saved[suffix] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = saved[suffix];
        }
      }
    }
  });

  test("ignores missing file", () => {
    expect(() => loadEnvFile(path.join(makeTempDir(), "missing.env"))).not.toThrow();
  });

  test("throws on malformed line without equals", () => {
    const dir = makeTempDir();
    const envPath = path.join(dir, ".env");
    writeFileSync(envPath, "NOT_A_PAIR\n", "utf8");
    expect(() => loadEnvFile(envPath)).toThrow(/expected KEY=VALUE/);
  });
});
