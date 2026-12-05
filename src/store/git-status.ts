import type { TaskGitStatus } from "../shared/types";

async function gitRead(dir: string, ...args: string[]) {
  const proc = Bun.spawn(["git", "--no-optional-locks", ...args], {
    cwd: dir,
    stdout: "pipe",
    stderr: "ignore",
  });
  const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { output: output.trim(), code };
}

export async function readTaskGitStatus(
  dir: string | undefined,
  branch: string | undefined,
  baseBranch: string,
): Promise<TaskGitStatus> {
  const result: TaskGitStatus = { branch, baseBranch };
  if (!branch) return { ...result, problem: "no_branch" };
  if (!dir) return { ...result, problem: "no_repo" };

  try {
    if ((await gitRead(dir, "rev-parse", "--git-dir")).code !== 0) {
      return { ...result, problem: "no_repo" };
    }
  } catch {
    return { ...result, problem: "no_repo" };
  }

  const ref = `refs/heads/${branch}`;
  const baseRef = `refs/heads/${baseBranch}`;
  const detail = await gitRead(dir, "for-each-ref",
    "--format=%(refname)%00%(objectname:short)%00%(upstream)%00%(upstream:short)%00%(worktreepath)",
    "--", ref);
  if (detail.code !== 0) throw new Error("Không thể đọc thông tin nhánh Git.");
  const row = detail.output.split("\n").find((line) => line.startsWith(`${ref}\0`));
  if (!row) return { ...result, problem: "missing_branch" };

  const [, commit, upstreamRef, upstream, worktree] = row.split("\0");
  result.commit = commit;
  const [ancestor, dirty, ahead] = await Promise.all([
    gitRead(dir, "merge-base", "--is-ancestor", ref, baseRef),
    worktree ? gitRead(worktree, "status", "--porcelain", "--untracked-files=normal").catch(() => undefined) : undefined,
    upstreamRef ? gitRead(dir, "rev-list", "--count", `${upstreamRef}..${ref}`, "--") : undefined,
  ]);
  if (ancestor.code === 0 || ancestor.code === 1) result.merged = ancestor.code === 0;
  if (dirty?.code === 0) result.dirty = dirty.output !== "";
  if (upstream) result.upstream = upstream;
  if (ahead?.code === 0 && /^\d+$/.test(ahead.output)) result.ahead = Number(ahead.output);
  return result;
}
