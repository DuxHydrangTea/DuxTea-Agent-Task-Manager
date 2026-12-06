import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const MAX_FILE = 256 * 1024;
const MAX_LOG = 12_000;
const MAX_SCAN_FILES = 1500;
const MAX_SCAN_BYTES = 8 * 1024 * 1024;
const RESERVED = /^(?:\.git|\.env(?:\..*)?|\.duxtea-agent-task-manager|\.agent-kanban|node_modules|\.npmrc|\.netrc|\.ssh|\.aws|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?)$|\.(?:pem|p12|pfx|key)$/i;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
const CHILD_ENV = /^(?:path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|lang|lc_.*)$/i;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const schemas = {
  list_files: z.object({ filter: z.string().max(200).optional() }),
  search_text: z.object({ query: z.string().min(1).max(200), filter: z.string().max(200).optional() }),
  read_file: z.object({ path: z.string().min(1), start_line: z.number().int().min(1).optional() }),
  edit_file: z.object({ path: z.string().min(1), old_text: z.string().min(1).max(22000).nullable(), new_text: z.string().max(22000) }),
  run_tests: z.object({}),
};

const descriptions: Record<keyof typeof schemas, string> = {
  list_files: "List Git-visible files in the worktree. Optionally filter by a path substring.",
  search_text: "Find literal text in worktree files. Use a path substring to narrow the search.",
  read_file: "Read up to 160 lines of a UTF-8 text file at a worktree-relative path.",
  edit_file: "Replace one exact occurrence of old_text with new_text. Use null old_text to create a file. Keep text outside the edit intact.",
  run_tests: "Run the repository's Bun test script or Bun test suite from the task worktree.",
};

export const agentTools = (Object.keys(schemas) as Array<keyof typeof schemas>).map((name) => ({
  type: "function",
  function: { name, description: descriptions[name], parameters: z.toJSONSchema(schemas[name]) },
}));

function pathParts(input: string): string[] {
  const parts = input.split(/[/\\]/);
  if (input.length > 400 || parts.some((part) => !part || part === "." || part === ".." ||
    /[:*?"<>|\u0000-\u001f]|[ .]$/.test(part) || RESERVED.test(part) || WINDOWS_DEVICE.test(part))) {
    throw new Error("This path is outside the allowed worktree files.");
  }
  return parts;
}

function statIfPresent(file: string) {
  return lstatSync(file, { throwIfNoEntry: false });
}

type TestOutput = (channel: "stdout" | "stderr", text: string, complete: boolean) => void;

async function limitedOutput(
  stream: ReadableStream<Uint8Array>, signal: AbortSignal, onOutput: (text: string, complete: boolean) => void,
): Promise<string> {
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const output = new TextDecoder();
  let text = "";
  let discarded = false;
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += output.decode(value, { stream: true });
      if (text.length > MAX_LOG) {
        discarded = true;
        text = text.slice(-MAX_LOG);
      }
      onOutput((discarded ? "[Earlier output truncated]\n" : "") + text, false);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  const result = (discarded ? "[Earlier output truncated]\n" : "") + text + output.decode();
  onOutput(result, true);
  return result;
}

export class AgentWorktree {
  private readonly root: string;
  private readonly env = Object.fromEntries(Object.entries(process.env)
    .filter(([key, value]) => CHILD_ENV.test(key) && value !== undefined));
  private readonly testCommand?: string[];
  passed = false;
  lastTest = "";

  constructor(root: string, private readonly signal: AbortSignal) {
    this.root = realpathSync(root);
    const bun = Bun.which("bun") ?? (process.execPath.toLowerCase().endsWith("bun.exe") || path.basename(process.execPath) === "bun"
      ? process.execPath : undefined);
    if (!bun) return;
    const manifest = this.optionalText("package.json");
    if (manifest && typeof JSON.parse(manifest).scripts?.test === "string") {
      this.testCommand = [bun, "--no-env-file", "run", "test"];
    } else if (statIfPresent(path.join(this.root, "bun.lock")) || statIfPresent(path.join(this.root, "bun.lockb"))) {
      this.testCommand = [bun, "--no-env-file", "test"];
    }
  }

  instructions(): string {
    return this.optionalText("AGENTS.md").slice(0, 8000);
  }

  testInvocation(): string | undefined {
    return this.testCommand?.map((arg) => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(" ");
  }

  changedFiles(): string[] {
    const tracked = this.git(["diff", "HEAD", "--name-only", "--no-renames", "-z"]);
    const untracked = this.git(["ls-files", "--others", "--exclude-standard", "-z"]);
    return [...new Set([...tracked, ...untracked])].slice(0, 60);
  }

  async call(name: string, args: unknown, onTestOutput: TestOutput = () => {}): Promise<Record<string, unknown>> {
    this.signal.throwIfAborted();
    switch (name) {
      case "list_files": {
        const { filter } = schemas.list_files.parse(args);
        const files = this.files(filter);
        return { files: files.slice(0, 200), total: files.length };
      }
      case "search_text": {
        const { query, filter } = schemas.search_text.parse(args);
        return this.search(query, filter);
      }
      case "read_file": {
        const { path: file, start_line = 1 } = schemas.read_file.parse(args);
        const lines = this.readText(file).split("\n");
        const selected = lines.slice(start_line - 1, start_line + 159);
        return { path: file, start_line, total_lines: lines.length, text: selected.join("\n").slice(0, 16_000) };
      }
      case "edit_file": {
        const { path: file, old_text, new_text } = schemas.edit_file.parse(args);
        this.edit(file, old_text, new_text);
        return { edited: file };
      }
      case "run_tests":
        schemas.run_tests.parse(args);
        return this.test(onTestOutput);
      default:
        throw new Error("Unknown tool.");
    }
  }

  private resolve(file: string, createParents = false): string {
    const parts = pathParts(file);
    let resolved = this.root;
    for (const [index, part] of parts.entries()) {
      resolved = path.join(resolved, part);
      const stat = statIfPresent(resolved);
      if (stat?.isSymbolicLink()) throw new Error("Symbolic links are not supported.");
      if (index < parts.length - 1) {
        if (!stat && createParents) mkdirSync(resolved);
        else if (!stat?.isDirectory()) throw new Error("The parent directory does not exist.");
      } else if (stat && !stat.isFile()) {
        throw new Error("Use a regular text file.");
      }
    }
    return resolved;
  }

  private readText(file: string): string {
    const resolved = this.resolve(file);
    const stat = statIfPresent(resolved);
    if (!stat || stat.size > MAX_FILE) throw new Error("File is missing or exceeds 256 KiB.");
    const contents = readFileSync(resolved);
    if (contents.includes(0)) throw new Error("Use a UTF-8 text file.");
    return decoder.decode(contents);
  }

  private optionalText(file: string): string {
    try {
      return this.readText(file);
    } catch {
      return "";
    }
  }

  private git(args: string[]): string[] {
    const result = Bun.spawnSync(["git", "--no-optional-locks", ...args], {
      cwd: this.root, env: this.env, stdout: "pipe", stderr: "ignore", timeout: 5000, maxBuffer: 2 * 1024 * 1024,
    });
    if (!result.success) throw new Error("Không đọc được danh sách file Git trong worktree.");
    return result.stdout.toString().split("\0").filter(Boolean);
  }

  private files(filter = ""): string[] {
    const term = filter.toLowerCase();
    return [...new Set(this.git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"]))].filter((file) => {
      if (!file.toLowerCase().includes(term)) return false;
      try {
        pathParts(file);
        return true;
      } catch {
        return false;
      }
    });
  }

  private search(query: string, filter?: string) {
    const files = this.files(filter);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    const needle = query.toLowerCase();
    let bytes = 0;
    let scanned = 0;
    for (const file of files.slice(0, MAX_SCAN_FILES)) {
      if (bytes >= MAX_SCAN_BYTES || matches.length >= 40) break;
      const text = this.optionalText(file);
      scanned++;
      bytes += Buffer.byteLength(text);
      for (const [i, line] of text.split("\n").entries()) {
        if (!line.toLowerCase().includes(needle)) continue;
        matches.push({ path: file, line: i + 1, text: line.slice(0, 300) });
        if (matches.length >= 40) break;
      }
    }
    return { matches, truncated: scanned < files.length || matches.length >= 40 };
  }

  private edit(file: string, oldText: string | null, newText: string): void {
    const resolved = this.resolve(file, oldText === null);
    if (oldText === null) {
      writeFileSync(resolved, newText, { flag: "wx" });
    } else {
      const original = this.readText(file);
      const needle = original.includes("\r\n") ? oldText.replace(/\r?\n/g, "\r\n") : oldText;
      const replacement = original.includes("\r\n") ? newText.replace(/\r?\n/g, "\r\n") : newText;
      const index = original.indexOf(needle);
      if (index < 0 || original.indexOf(needle, index + 1) >= 0) {
        throw new Error("old_text must match exactly once. Read the file and use more surrounding text.");
      }
      const contents = original.slice(0, index) + replacement + original.slice(index + needle.length);
      if (Buffer.byteLength(contents) > MAX_FILE) throw new Error("Edited file exceeds 256 KiB.");
      const temp = path.join(path.dirname(resolved), ".agent-edit-" + randomUUID());
      try {
        writeFileSync(temp, contents, { mode: lstatSync(resolved).mode, flag: "wx" });
        renameSync(temp, resolved);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    this.passed = false;
  }

  private async test(onOutput: TestOutput) {
    this.passed = false;
    if (!this.testCommand) {
      this.lastTest = "Không tìm thấy Bun và cấu hình kiểm thử tương thích trong worktree.";
      return { error: this.lastTest };
    }
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(90_000)]);
    const proc = Bun.spawn(this.testCommand, {
      cwd: this.root, env: this.env, stdin: "ignore", stdout: "pipe", stderr: "pipe", signal, killSignal: "SIGKILL",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      limitedOutput(proc.stdout, signal, (text, complete) => onOutput("stdout", text, complete)),
      limitedOutput(proc.stderr, signal, (text, complete) => onOutput("stderr", text, complete)),
    ]);
    this.passed = !signal.aborted && exitCode === 0;
    this.lastTest = this.testCommand.slice(2).join(" ") + (signal.aborted ? " · quá thời gian" : " · mã thoát " + exitCode);
    return { test: this.lastTest, passed: this.passed, exitCode, timedOut: signal.aborted, stdout, stderr };
  }
}
