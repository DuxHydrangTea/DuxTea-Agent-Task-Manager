import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  EXTRAS,
  TASK_MANAGER_SKILL_FILE,
  MAX_SKILL_SIZE,
  fetchAllSkills,
  fetchSkill,
  installSkills,
} from "../src/skill/skill";

const servers: Array<ReturnType<typeof Bun.serve>> = [];
const tempDirs: string[] = [];

function startServer(
  handler: (req: Request, serverUrl: string) => Response | Promise<Response>
): string {
  let baseUrl = "";
  const srv = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => handler(req, baseUrl),
  });
  baseUrl = `http://127.0.0.1:${srv.port}`;
  servers.push(srv);
  return baseUrl;
}

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kaban-skill-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()!.stop(true);
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("skill sync", () => {
  test("fetchSkill downloads valid SKILL.md", async () => {
    const want = "---\nname: duxtea-agent-task-manager\n---\nbody\n";
    const base = startServer(() => new Response(want));
    const got = await fetchSkill(`${base}/SKILL.md`, true);
    expect(new TextDecoder().decode(got)).toBe(want);
  });

  test("fetchSkill follows safe loopback redirect", async () => {
    const want = "---\nname: duxtea-agent-task-manager\n---\nredirected\n";
    const base = startServer((req) => {
      const url = new URL(req.url);
      if (url.pathname === "/old") {
        return new Response(null, {
          status: 302,
          headers: { location: "/new" },
        });
      }
      return new Response(want);
    });
    const got = await fetchSkill(`${base}/old`, true);
    expect(new TextDecoder().decode(got)).toBe(want);
  });

  test("fetchSkill rejects 404, HTML, oversized body, insecure schemes, and external HTTP redirect", async () => {
    const base = startServer((req) => {
      const url = new URL(req.url);
      if (url.pathname === "/missing") return new Response("nope", { status: 404 });
      if (url.pathname === "/html") return new Response("<!doctype html><html></html>");
      if (url.pathname === "/huge") {
        return new Response(`---\n${"x".repeat(MAX_SKILL_SIZE + 10)}`);
      }
      if (url.pathname === "/redir-ext") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://example.com/SKILL.md" },
        });
      }
      return new Response("plain text");
    });

    await expect(fetchSkill(`${base}/missing`, true)).rejects.toThrow(/404/);
    await expect(fetchSkill(`${base}/html`, true)).rejects.toThrow(/not a SKILL\.md/);
    await expect(fetchSkill(`${base}/huge`, true)).rejects.toThrow(/larger than/);
    await expect(fetchSkill("http://example.com/SKILL.md", true)).rejects.toThrow(/must be https/);
    await expect(fetchSkill("ftp://example.com/SKILL.md", true)).rejects.toThrow(/must be https/);
    await expect(fetchSkill(`${base}/redir-ext`, true)).rejects.toThrow(/must be https/);
  });

  test("installSkills writes every file into every root", () => {
    const r1 = makeTempDir();
    const r2 = makeTempDir();
    const written = installSkills(
      [
        { rel: TASK_MANAGER_SKILL_FILE, body: new TextEncoder().encode("duxtea-agent-task-manager") },
        { rel: "duxtea-task-plan/SKILL.md", body: new TextEncoder().encode("plan") },
      ],
      r1,
      r2
    );
    expect(written).toHaveLength(4);
    expect(readFileSync(path.join(r1, TASK_MANAGER_SKILL_FILE), "utf8")).toBe("duxtea-agent-task-manager");
    expect(readFileSync(path.join(r2, "duxtea-task-plan/SKILL.md"), "utf8")).toBe("plan");
  });

  test("fetchAllSkills downloads full tree when available", async () => {
    const base = startServer((req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/SKILL.md")) {
        return new Response(`---\nname: test\n---\n${url.pathname}`);
      }
      if (url.pathname.endsWith(".md")) {
        return new Response(`# Guide for ${url.pathname}\n`);
      }
      return new Response("not found", { status: 404 });
    });

    const { files, skipped } = await fetchAllSkills(`${base}/skills/${TASK_MANAGER_SKILL_FILE}`);
    expect(skipped).toHaveLength(0);
    expect(files).toHaveLength(1 + EXTRAS.length);
    expect(files[0].rel).toBe(TASK_MANAGER_SKILL_FILE);
  });

  test("fetchAllSkills skips missing extras gracefully", async () => {
    const base = startServer((req) => {
      const url = new URL(req.url);
      if (url.pathname === `/skills/${TASK_MANAGER_SKILL_FILE}`) {
        return new Response("---\nname: duxtea-agent-task-manager\n---\n");
      }
      return new Response("missing", { status: 404 });
    });

    const { files, skipped } = await fetchAllSkills(`${base}/skills/${TASK_MANAGER_SKILL_FILE}`);
    expect(files).toHaveLength(1);
    expect(files[0].rel).toBe(TASK_MANAGER_SKILL_FILE);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].message).toContain("duxtea-task-plan");
  });

  test("fetchAllSkills returns only main skill on non-standard path", async () => {
    const base = startServer(() => new Response("---\nname: custom\n---\nhi\n"));
    const { files, skipped } = await fetchAllSkills(`${base}/mirror/SKILL.md`);
    expect(files).toHaveLength(1);
    expect(files[0].rel).toBe(TASK_MANAGER_SKILL_FILE);
    expect(skipped).toHaveLength(0);
  });

  test("fetchAllSkills skips HTML reference guides", async () => {
    const base = startServer((req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/SKILL.md")) {
        return new Response("---\nname: duxtea-agent-task-manager\n---\n");
      }
      if (url.pathname.endsWith("/diagrams.md")) {
        return new Response("<html>404</html>");
      }
      return new Response("# Reference\n");
    });

    const { files, skipped } = await fetchAllSkills(`${base}/skills/${TASK_MANAGER_SKILL_FILE}`);
    expect(skipped).toHaveLength(1);
    expect(files).toHaveLength(1); // whole duxtea-task-plan bundle skipped when diagrams.md is invalid HTML
    expect(files.some((f) => f.rel === "duxtea-task-plan/diagrams.md")).toBe(false);
    expect(existsSync(path.join(makeTempDir(), "nonexistent"))).toBe(false);
  });
});
