import { createHmac, randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import type { BasePushPreview } from "../shared/types";

const key = randomBytes(32);
const pushing = new Set<string>();
const headRef = "refs/heads/";
const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export class GitPushError extends Error {
  constructor(readonly status: 400 | 409 | 502 | 504, message: string) {
    super(message);
  }
}

function gitDirectory(dir?: string): string {
  if (!dir) throw new GitPushError(400, "Dự án chưa có thư mục Git.");
  try {
    return realpathSync(dir);
  } catch {
    throw new GitPushError(400, "Không tìm thấy thư mục dự án.");
  }
}

async function git(dir: string, args: string[], timeout = 8_000) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const command = Bun.spawn(["git", "--no-optional-locks", ...args], {
      cwd: dir,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      signal,
    });
    const [stdout, code] = await Promise.all([new Response(command.stdout).text(), command.exited]);
    if (signal.aborted) throw new GitPushError(504, "Git phản hồi quá chậm. Mở lại Sync để kiểm tra trạng thái remote.");
    return { code, stdout: stdout.replace(/\r?\n$/, "") };
  } catch (err) {
    if (err instanceof GitPushError) throw err;
    if (signal.aborted) throw new GitPushError(504, "Git phản hồi quá chậm. Mở lại Sync để kiểm tra trạng thái remote.");
    throw new GitPushError(400, "Không chạy được Git trong thư mục dự án.");
  }
}

async function inspect(dir: string, project: string, branch: string) {
  const source = headRef + branch;
  const [refs, remotes] = await Promise.all([
    git(dir, ["for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(push:remotename)%00%(push:remoteref)%00%(upstream:remotename)%00%(upstream:remoteref)",
      "--", source]),
    git(dir, ["remote"]),
  ]);
  if (refs.code !== 0 || remotes.code !== 0) throw new GitPushError(400, "Thư mục dự án không phải repo Git hợp lệ.");
  const row = refs.stdout.split(/\r?\n/).find((entry) => entry.startsWith(`${source}\0`));
  const [, commit, pushRemote, pushRef, upstreamRemote, upstreamRef] = row?.split("\0") ?? [];
  if (!commit || !objectId.test(commit)) throw new GitPushError(400, `Không tìm thấy nhánh gốc ${branch} ở local.`);

  const names = remotes.stdout.split(/\r?\n/).filter(Boolean);
  const remote = pushRemote || upstreamRemote || (names.includes("origin") ? "origin" : names.length === 1 ? names[0] : "");
  if (!remote || !names.includes(remote)) {
    throw new GitPushError(400, names.length ? "Cần cấu hình remote push hoặc upstream cho nhánh gốc." : "Repo chưa có remote để push.");
  }
  const target = (remote === pushRemote && pushRef) || (remote === upstreamRemote && upstreamRef) || source;
  if (!target.startsWith(headRef)) throw new GitPushError(400, "Đích push của nhánh gốc cần là một nhánh Git.");
  const configured = await git(dir, ["remote", "get-url", "--push", "--all", "--", remote]);
  const urls = configured.stdout.split(/\r?\n/).filter(Boolean);
  if (configured.code !== 0 || !urls.length) throw new GitPushError(400, "Remote chưa có URL push.");
  if (urls.length > 1) throw new GitPushError(400, "Remote có nhiều URL push. Hãy cấu hình một đích push cho Sync.");

  const remoteHead = await git(dir, ["ls-remote", "--refs", "--exit-code", "--", urls[0], target], 15_000);
  if (remoteHead.code !== 0 && remoteHead.code !== 2) {
    throw new GitPushError(502, "Không đọc được nhánh trên remote. Kiểm tra kết nối và quyền Git.");
  }
  const remoteCommit = remoteHead.stdout.split(/\r?\n/).map((line) => line.split("\t"))
    .find(([, ref]) => ref === target)?.[0];
  if (remoteHead.code === 0 && (!remoteCommit || !objectId.test(remoteCommit))) {
    throw new GitPushError(502, "Remote trả về thông tin nhánh không hợp lệ.");
  }
  if (remoteCommit && remoteCommit !== commit) {
    const ancestor = await git(dir, ["merge-base", "--is-ancestor", remoteCommit, commit]);
    if (ancestor.code !== 0) throw new GitPushError(409, "Remote có thay đổi. Hãy fetch và đồng bộ nhánh gốc trước khi push.");
  }

  const range = remoteCommit ? `${remoteCommit}..${commit}` : commit;
  const [count, log] = await Promise.all([
    git(dir, ["rev-list", "--count", range, "--"]),
    git(dir, ["log", "--max-count=10", "--format=%h %s", range, "--"]),
  ]);
  if (count.code !== 0 || log.code !== 0 || !/^\d+$/.test(count.stdout)) {
    throw new GitPushError(400, "Không đọc được các commit sẽ push.");
  }
  const token = createHmac("sha256", key).update(JSON.stringify([
    dir, project, branch, commit, remote, target, urls[0], remoteCommit ?? null,
  ])).digest("hex");
  const preview: BasePushPreview = {
    branch, remote, targetBranch: target.slice(headRef.length), count: Number(count.stdout),
    commits: log.stdout.split(/\r?\n/).filter(Boolean), token,
  };
  return { preview, commit, target };
}

export async function previewBasePush(dir: string | undefined, project: string, branch: string): Promise<BasePushPreview> {
  return (await inspect(gitDirectory(dir), project, branch)).preview;
}

export async function pushBaseBranch(dir: string | undefined, project: string, branch: string, token: string) {
  const folder = gitDirectory(dir);
  if (pushing.has(folder)) throw new GitPushError(409, "Repo đang có một thao tác push.");
  pushing.add(folder);
  try {
    const { preview, commit, target } = await inspect(folder, project, branch);
    if (preview.token !== token) throw new GitPushError(409, "Nhánh hoặc remote đã thay đổi. Hãy mở lại Sync để xác nhận.");
    const { remote, targetBranch, count } = preview;
    if (count > 0) {
      const push = await git(folder, [
        "push", "--porcelain", "--no-force", "--no-follow-tags", "--recurse-submodules=no",
        "--", remote, `${commit}:${target}`,
      ], 60_000);
      if (push.code !== 0) throw new GitPushError(409, `Remote ${remote} từ chối push. Kiểm tra quyền Git và trạng thái nhánh đích.`);
    }
    return { branch, remote, targetBranch, count };
  } finally {
    pushing.delete(folder);
  }
}
