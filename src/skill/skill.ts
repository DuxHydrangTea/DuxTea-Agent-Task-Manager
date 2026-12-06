import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import taskManagerSkill from "./guides/task-manager.md" with { type: "text" };
import taskPlanSkill from "./guides/task-plan.md" with { type: "text" };

export const TASK_MANAGER_SKILL_FILE = "duxtea-agent-task-manager/SKILL.md";
const TASK_PLAN_SKILL_FILE = "duxtea-task-plan/SKILL.md";
export const EXTRAS = [
  TASK_PLAN_SKILL_FILE,
  "duxtea-task-plan/diagrams.md",
  "duxtea-task-plan/system-design.md",
  "duxtea-task-plan/revising.md",
  "duxtea-task-plan/html-plans.md",
] as const;

export const MAX_SKILL_SIZE = 256 << 10; // 256 KiB

export interface SkillFile {
  rel: string;
  body: Uint8Array;
}

export function bundledSkills(): { files: SkillFile[]; skipped: Error[] } {
  const encoder = new TextEncoder();
  return { files: [
    { rel: TASK_MANAGER_SKILL_FILE, body: encoder.encode(taskManagerSkill) },
    { rel: TASK_PLAN_SKILL_FILE, body: encoder.encode(taskPlanSkill) },
  ], skipped: [] };
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "localhost" || clean === "127.0.0.1" || clean === "::1";
}

export function checkScheme(u: URL): void {
  if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) {
    return;
  }
  throw new Error(`skill URL must be https: ${u.toString()}`);
}

export async function fetchSkill(rawURL: string, frontMatter = true): Promise<Uint8Array> {
  let currentUrl: URL;
  try {
    currentUrl = new URL(rawURL);
  } catch (err) {
    throw new Error(`bad skill URL: ${(err as Error).message}`);
  }
  checkScheme(currentUrl);

  let resp: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      resp = await fetch(currentUrl.toString(), {
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (err) {
      throw new Error(`fetch skill: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) break;
      const nextUrl = new URL(loc, currentUrl);
      checkScheme(nextUrl);
      currentUrl = nextUrl;
      continue;
    }
    break;
  }

  if (!resp) {
    throw new Error("fetch skill: no response");
  }
  if (resp.status >= 300 && resp.status < 400) {
    throw new Error("too many redirects");
  }
  if (resp.status !== 200) {
    throw new Error(`fetch skill: ${rawURL} returned ${resp.status} ${resp.statusText}`);
  }

  const buf = new Uint8Array(await resp.arrayBuffer());
  if (buf.byteLength > MAX_SKILL_SIZE) {
    throw new Error(`fetch skill: response is larger than ${MAX_SKILL_SIZE} bytes`);
  }

  const text = new TextDecoder().decode(buf);
  if (frontMatter && !text.startsWith("---\n") && !text.startsWith("---\r\n")) {
    throw new Error(`fetch skill: ${rawURL} is not a SKILL.md (no front matter)`);
  }
  if (!frontMatter && text.trimStart().startsWith("<")) {
    throw new Error(`fetch skill: ${rawURL} is not markdown`);
  }
  return buf;
}

export async function fetchAllSkills(
  rawURL: string
): Promise<{ files: SkillFile[]; skipped: Error[] }> {
  const body = await fetchSkill(rawURL, true);
  const files: SkillFile[] = [{ rel: TASK_MANAGER_SKILL_FILE, body }];

  if (!rawURL.endsWith(TASK_MANAGER_SKILL_FILE)) {
    return { files, skipped: [] };
  }
  const base = rawURL.slice(0, -TASK_MANAGER_SKILL_FILE.length);
  const planFiles: SkillFile[] = [];

  for (const rel of EXTRAS) {
    try {
      const b = await fetchSkill(base + rel, rel.endsWith("SKILL.md"));
      planFiles.push({ rel, body: b });
    } catch (err) {
      return {
        files,
        skipped: [new Error(`duxtea-task-plan skill not installed: ${(err as Error).message}`)],
      };
    }
  }
  return { files: [...files, ...planFiles], skipped: [] };
}

export function installSkills(files: SkillFile[], ...roots: string[]): string[] {
  const written: string[] = [];
  for (const root of roots) {
    for (const f of files) {
      const target = path.join(root, ...f.rel.split("/"));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, f.body, { mode: 0o644 });
      written.push(target);
    }
  }
  return written;
}
