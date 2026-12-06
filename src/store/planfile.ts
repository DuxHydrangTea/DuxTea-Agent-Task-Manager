import {
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  closeSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { PROJECT_DATA_DIR } from "../shared/brand";
import { PLAN_STORAGE_FILES } from "../shared/constants";
import type { Task } from "../shared/types";
import { isHTMLPlan } from "./store";

export const PLAN_DIR = `${PROJECT_DATA_DIR}/plans`;
export const MAX_PLAN = 1 << 20; // 1 MiB

const CSS_LINK_RE = /<link rel="stylesheet" href="_assets\/plan\.css">\r?\n?/;
const JS_LINK_RE = /<script src="_assets\/plan\.js"( defer)?><\/script>\r?\n?/;
const BACK_RE = /\s*<a class="back" href="index\.html">[^<]*<\/a>/g;
const FRONT_RE = /^\s*---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const STATUS_RE = /^status:\s*["']?([a-z-]+)["']?\s*$/m;
const FM_STATUS_RE = /^status:.*$/m;
const HTML_STATUS_RE = /data-status="([a-z-]+)"/;
const MDX_HEAD_RE = /^(?:[ \t]*(?:import|export)\s[^\n]*\r?\n|[ \t]*\r?\n)*/;
const SLUG_RE = /[^a-z0-9]+/g;

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function toSlash(p: string): string {
  return p.split(path.sep).join("/");
}

export function planFile(dir: string, rawPath: string): { abs: string; rel: string } {
  if (!dir) {
    throw new Error("this project has no folder on disk; send the plan as body instead");
  }
  const joined = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(dir, rawPath);
  const outsideErr = new Error(`path must be inside the project folder ${dir}`);

  if (!isInside(path.resolve(dir), joined)) {
    throw outsideErr;
  }

  const rootReal = realpathSync(dir);
  let existing = joined;
  let rest = "";

  while (true) {
    try {
      lstatSync(existing);
      break;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) throw outsideErr;
      rest = rest ? path.join(path.basename(existing), rest) : path.basename(existing);
      existing = parent;
    }
  }

  const resolved = realpathSync(existing);
  const real = rest ? path.join(resolved, rest) : resolved;
  if (!isInside(rootReal, real)) {
    throw outsideErr;
  }

  const rel = toSlash(path.relative(rootReal, real));
  return { abs: real, rel };
}

export function mdPlan(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext === ".md" || ext === ".mdx" || ext === ".markdown";
}

export function isHTMLFile(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === ".html";
}

export function planExt(filePath: string): boolean {
  return mdPlan(filePath) || isHTMLFile(filePath);
}

export function parsePlan(src: string): { body: string; status: string } {
  let status = "";
  if (isHTMLPlan(src)) {
    const m = src.match(HTML_STATUS_RE);
    if (m) status = m[1];
    return { body: src.trim(), status };
  }
  let rest = src;
  const fm = src.match(FRONT_RE);
  if (fm) {
    const sm = fm[1].match(STATUS_RE);
    if (sm) status = sm[1];
    rest = src.slice(fm[0].length);
  }
  const head = rest.match(MDX_HEAD_RE)?.[0] ?? "";
  return { body: rest.slice(head.length).trim(), status };
}

export function setFileStatus(old: string, status: string): string {
  const m = old.match(FRONT_RE);
  if (!m) {
    return `---\nstatus: ${status}\n---\n${old}`;
  }
  let inner = m[1].replace(/\r\n/g, "\n");
  if (FM_STATUS_RE.test(inner)) {
    inner = inner.replace(FM_STATUS_RE, `status: ${status}`);
  } else {
    inner = `${inner.replace(/\n+$/, "")}\nstatus: ${status}`;
  }
  return `---\n${inner}\n---\n${old.slice(m[0].length)}`;
}

export function renderPlanFile(old: string, body: string, status: string): string {
  let front = "";
  let rest = old;
  const fm = old.match(FRONT_RE);
  if (fm) {
    front = fm[0];
    rest = old.slice(fm[0].length);
  }
  front = setFileStatus(front, status);
  const headTrimmed = (rest.match(MDX_HEAD_RE)?.[0] ?? "").trim();
  const head = headTrimmed ? `${headTrimmed}\n` : "";
  return `${front}${head}\n${body}\n`;
}

export function bundlePlan(page: string, root: string, pageDir: string): string {
  if (!CSS_LINK_RE.test(page) && !JS_LINK_RE.test(page)) {
    return page;
  }
  const readAsset = (name: string): string => {
    const { abs } = planFile(root, path.join(pageDir, "_assets", name));
    try {
      return readFileSync(abs, "utf8");
    } catch (err) {
      throw new Error(
        `${(err as Error).message} (run the skill's update_index.py, or bundle_plan.py, first)`
      );
    }
  };
  const css = readAsset("plan.css");
  const js = readAsset("plan.js");

  let out = page
    .replace(CSS_LINK_RE, () => `<style>\n${css}</style>\n`)
    .replace(JS_LINK_RE, () => `<script>\n${js}</script>\n`)
    .replace(BACK_RE, "");
  out = out.replace("<head>", '<head>\n<meta name="plan-bundle" content="standalone">');
  return out;
}

export function readPlanFile(dir: string, rawPath: string): { content: string; rel: string } {
  if (!planExt(rawPath)) {
    throw new Error("path must be a .md, .mdx or .html file");
  }
  const { abs, rel } = planFile(dir, rawPath);
  const fd = openSync(abs, "r");
  let content: string;
  try {
    const buf = Buffer.alloc(MAX_PLAN + 1);
    const bytesRead = readSync(fd, buf, 0, MAX_PLAN + 1, 0);
    content = buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
  if (!isHTMLFile(abs)) {
    return { content, rel };
  }
  return { content: bundlePlan(content, dir, path.dirname(abs)), rel };
}

export function writeFileAtomic(absPath: string, data: string): void {
  const dir = path.dirname(absPath);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  try {
    writeFileSync(tmp, data, { encoding: "utf8", mode: 0o644 });
    renameSync(tmp, absPath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function writePlanFile(
  dir: string,
  rel: string,
  body: string,
  status: string,
  statusOnly: boolean
): void {
  if (isHTMLPlan(body)) return;
  if (path.isAbsolute(rel) || !mdPlan(rel)) {
    throw new Error(`${rel} is not a markdown plan file`);
  }
  const { abs } = planFile(dir, rel);
  const direct = path.join(dir, rel);
  try {
    const st = lstatSync(direct);
    if (st.isSymbolicLink()) {
      throw new Error(`${rel} is a symlink or not a markdown plan file; plan files must be regular files`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
  if (!mdPlan(abs)) {
    throw new Error(`${rel} is a symlink or not a markdown plan file; plan files must be regular files`);
  }

  let old = "";
  try {
    old = readFileSync(abs, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const next =
    statusOnly && old.length > 0
      ? setFileStatus(old, status)
      : renderPlanFile(old, body, status);

  if (next === old) return;
  writeFileAtomic(abs, next);
}

export function newPlanPath(t: Pick<Task, "id" | "title">): string {
  const rawSlug = t.title.toLowerCase().replace(SLUG_RE, "-").slice(0, 48).replace(/^-+|-+$/g, "");
  const slug = rawSlug || "plan";
  return `${PLAN_DIR}/${t.id.toLowerCase()}-${slug}.mdx`;
}

export { PLAN_STORAGE_FILES };
