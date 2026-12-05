import { createHash, timingSafeEqual } from "node:crypto";
import { colByRole, NAME_RE, ROLE_CLOSED } from "../shared/constants";
import type {
  HandoffGit,
  HandoffHistory,
  HandoffLease,
  HandoffRequest,
  HandoffResult,
  HandoffSnapshot,
  HandoffSummary,
  Task,
} from "../shared/types";
import type { ProjectStore } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const statesOnBoard = ["pending", "ready", "active"] as const;

export function isHandoffOpen(state?: HandoffSummary["state"]): boolean {
  return state !== undefined && (statesOnBoard as readonly string[]).includes(state);
}

export const handoffErrorStatus = {
  INVALID_INPUT: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  WORKTREE_BLOCKED: 409,
  RETRYABLE: 503,
} as const;

export class HandoffError extends Error {
  constructor(readonly code: keyof typeof handoffErrorStatus, message: string, readonly current?: HandoffSummary) {
    super(message);
  }
}

type Operation = "prepare" | "recover" | "confirm" | "cancel" | "resume" | "close" | "finish";
type HandoffRow = {
  state: Exclude<HandoffSummary["state"], "legacy">;
  revision: number;
  from_agent: string;
  target_agent: string;
  snapshot: string;
  lease_hash: string;
};
type Transition = {
  state: HandoffRow["state"];
  from: string;
  target?: string;
  snapshot: HandoffSnapshot;
  action: string;
  git?: HandoffGit;
  leaseHash?: string;
  reason?: string;
};

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function tokenHash(value: string | undefined): string {
  if (!value || !TOKEN.test(value) || Buffer.from(value, "base64url").toString("base64url") !== value) {
    throw new HandoffError("INVALID_INPUT", "Mã phiên cần là 32 byte mã hóa base64url.");
  }
  return digest(value);
}

function noteText(value: string): string {
  const note = typeof value === "string" ? value.trim() : "";
  if (!note || Array.from(note).length > 4000) {
    throw new HandoffError("INVALID_INPUT", "Ghi chú cần từ 1 đến 4.000 ký tự.");
  }
  return note;
}

function snapshotGit(task: Task): HandoffGit {
  return { mode: task.worktree ? "worktree" : "board_only", path: task.worktree, branch: task.branch };
}

function summary(row?: HandoffRow | null): HandoffSummary {
  if (!row) return { state: "legacy", revision: 0 };
  return {
    state: row.state, revision: row.revision, from: row.from_agent,
    ...(row.target_agent ? { target: row.target_agent } : {}),
    snapshot: JSON.parse(row.snapshot) as HandoffSnapshot,
  };
}

export class TaskHandoffs {
  constructor(private readonly store: ProjectStore) {}

  private get db() { return this.store.db; }
  private get project() { return this.store.pid; }

  private row(id: string): HandoffRow | null {
    return this.db.query<HandoffRow, [string, string]>(
      "SELECT state,revision,from_agent,target_agent,snapshot,lease_hash FROM task_handoffs WHERE project=? AND task_id=?",
    ).get(this.project, id);
  }

  get(id: string): HandoffSummary { return summary(this.row(id)); }

  list(): Map<string, HandoffSummary> {
    const rows = this.db.query<HandoffRow & { task_id: string }, [string]>(
      "SELECT task_id,state,revision,from_agent,target_agent,snapshot,lease_hash FROM task_handoffs WHERE project=?",
    ).all(this.project);
    return new Map(rows.map((row) => [row.task_id, summary(row)]));
  }

  history(id: string): HandoffHistory[] {
    this.task(id);
    return this.db.query<{ entry: string }, [string, string]>(
      "SELECT entry FROM task_handoff_history WHERE project=? AND task_id=? ORDER BY revision",
    ).all(this.project, id).map((row) => JSON.parse(row.entry) as HandoffHistory);
  }

  private task(id: string): Task {
    const found = this.db.query("SELECT 1 FROM tasks WHERE project=? AND id=?").get(this.project, id);
    if (!found) throw new HandoffError("NOT_FOUND", "Không tìm thấy task trong dự án này.");
    return this.store.task(id);
  }

  private agent(name: string): boolean {
    return NAME_RE.test(name) && Boolean(this.db.query("SELECT 1 FROM members WHERE name=? AND agent=1").get(name));
  }

  private editAllowed(who: string): void {
    if (!this.agent(who) || !this.store.meta().settings.perms.edit) {
      throw new HandoffError("FORBIDDEN", "Agent cần có quyền chỉnh sửa task.");
    }
  }

  private doing(task: Task): void {
    if (task.human) throw new HandoffError("FORBIDDEN", "Task này chỉ dành cho người dùng.");
    if (colByRole(this.store.meta().columns, "in_progress")?.id !== task.column) {
      throw new HandoffError("CONFLICT", "Task phải ở cột Đang làm.");
    }
  }

  private write<T>(who: string, via: string, id: string, fn: () => { result: T; action?: string; detail?: string }): T {
    return this.store.kdb.write(() => {
      const out = fn();
      return {
        pid: out.action ? this.project : "",
        event: { id: 0, t: 0, who, via, action: out.action ?? "", taskId: id, detail: out.detail },
        result: out.result,
      };
    });
  }

  private record(id: string, revision: number, who: string, change: Transition): HandoffSummary {
    this.db.query(`INSERT INTO task_handoffs(project,task_id,revision,state,from_agent,target_agent,snapshot,lease_hash)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(project,task_id) DO UPDATE SET revision=excluded.revision,
      state=excluded.state,from_agent=excluded.from_agent,target_agent=excluded.target_agent,
      snapshot=excluded.snapshot,lease_hash=excluded.lease_hash`)
      .run(this.project, id, revision, change.state, change.from, change.target ?? "",
        JSON.stringify(change.snapshot), change.leaseHash ?? "");
    const entry: HandoffHistory = {
      revision, time: Date.now(), by: who, action: change.action, target: change.target,
      snapshot: change.snapshot, reason: change.reason,
    };
    this.db.query("INSERT INTO task_handoff_history VALUES (?,?,?,?)")
      .run(this.project, id, revision, JSON.stringify(entry));
    return { state: change.state, revision, from: change.from, target: change.target, snapshot: change.snapshot };
  }

  private command(
    who: string, via: string, input: HandoffRequest, op: Operation, payload: unknown,
    change: (task: Task, previous: HandoffSummary, row: HandoffRow | null, git: HandoffGit) => Transition,
  ): HandoffResult {
    if (!UUID.test(input.requestId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw new HandoffError("INVALID_INPUT", "Request ID hoặc phiên bản bàn giao không hợp lệ.");
    }
    const requestId = input.requestId.toLowerCase();
    const fingerprint = digest(JSON.stringify([who, via, input.expectedRevision, payload]));
    const previousRequest = () => this.db.query<
      { fingerprint: string; revision: number; response: string }, [string, string, string, string]
    >("SELECT fingerprint,revision,response FROM task_handoff_requests WHERE project=? AND task_id=? AND operation=? AND request_id=?")
      .get(this.project, input.id, op, requestId);
    try {
      let observed: { task: Task; git: HandoffGit } | undefined;
      if (op !== "finish" && op !== "close" && !previousRequest() && this.get(input.id).revision === input.expectedRevision) {
        const task = this.task(input.id);
        observed = { task, git: this.inspect(task) };
      }
      return this.write(who, via, input.id, () => {
        const task = this.task(input.id);
        const row = this.row(input.id);
        const previous = summary(row);
        const replay = previousRequest();
        if (replay) {
          if (replay.fingerprint !== fingerprint || replay.revision !== previous.revision) {
            throw new HandoffError("CONFLICT", "Yêu cầu đã được dùng hoặc phiên đã thay đổi.", previous);
          }
          if (op === "resume") this.editAllowed(who);
          return { result: JSON.parse(replay.response) as HandoffResult };
        }
        if (input.expectedRevision !== previous.revision) {
          throw new HandoffError("CONFLICT", "Phiên bản bàn giao đã thay đổi.", previous);
        }
        if (observed && (observed.task.worktree !== task.worktree || observed.task.branch !== task.branch)) {
          throw new HandoffError("CONFLICT", "Nhánh hoặc worktree của task vừa thay đổi.", previous);
        }
        const transition = change(task, previous, row, observed?.git ?? snapshotGit(task));
        const next = this.record(input.id, previous.revision + 1, who, transition);
        const result: HandoffResult = {
          ...next, taskId: input.id, checklist: this.store.task(input.id).checklist, git: transition.git,
        };
        this.db.query("INSERT INTO task_handoff_requests VALUES (?,?,?,?,?,?,?)")
          .run(this.project, input.id, op, requestId, fingerprint, next.revision, JSON.stringify(result));
        return { result, action: transition.action, detail: next.target ? `${next.from} → ${next.target}` : next.from };
      });
    } catch (err) {
      if ((err as { code?: string }).code?.startsWith("SQLITE_BUSY")) {
        throw new HandoffError("RETRYABLE", "Bảng đang bận. Hãy thử lại cùng yêu cầu.");
      }
      throw err;
    }
  }

  inspect(task: Task): HandoffGit {
    const info = snapshotGit(task);
    if (!task.worktree) return info;
    try {
      return this.store.inspectHandoffWorktree(task);
    } catch (err) {
      const failure = err as Error & { code?: string };
      const retryable = failure.code === "RETRYABLE" || failure.code === "ENOENT";
      return { ...info, issue: failure.message, ...(retryable ? { retryable } : {}) };
    }
  }

  private requireGit(git: HandoffGit): void {
    if (git.issue || (git.mode === "worktree" && !git.head)) {
      throw new HandoffError(git.retryable ? "RETRYABLE" : "WORKTREE_BLOCKED",
        git.issue ?? "Không đọc được HEAD của worktree.");
    }
  }

  private newSnapshot(task: Task, who: string, note: string, from: string, via: "ui" | "mcp", git: HandoffGit): HandoffSnapshot {
    return {
      note, from, by: who, source: via === "mcp" ? "agent" : "coordinator",
      time: Date.now(), remaining: task.checklist.filter((item) => !item.done).map((item) => item.text),
      git,
    };
  }

  prepare(who: string, via: "ui" | "mcp", input: HandoffRequest & { note: string; target?: string; token?: string }): HandoffResult {
    const note = noteText(input.note);
    return this.command(who, via, input, via === "mcp" ? "prepare" : "recover",
      [note, input.target, input.token ? tokenHash(input.token) : ""], (task, previous, row, git) => {
        this.doing(task);
        if (!["legacy", "active"].includes(previous.state) || !task.assignee) {
          throw new HandoffError("CONFLICT", "Task chưa thể mở lần bàn giao mới.", previous);
        }
        if (via === "mcp") {
          this.editAllowed(who);
          if (task.assignee !== who) throw new HandoffError("FORBIDDEN", "Chỉ agent đang phụ trách được bàn giao.");
          this.checkLease(task, who, { expectedRevision: input.expectedRevision, token: input.token ?? "" }, row);
        } else if (previous.state === "legacy" && !this.agent(task.assignee)) {
          throw new HandoffError("FORBIDDEN", "Task cần được giao cho agent.");
        }
        if (input.target && !this.agent(input.target)) throw new HandoffError("INVALID_INPUT", "Agent đích không hợp lệ.");
        return {
          state: "pending", from: task.assignee, target: input.target,
          snapshot: this.newSnapshot(task, who, note, task.assignee, via, git), action: "handoff opened",
        };
      });
  }

  confirm(who: string, input: HandoffRequest & { target?: string; stopped: boolean }, cancel = false): HandoffResult {
    return this.command(who, "ui", input, cancel ? "cancel" : "confirm", [input.target, input.stopped], (task, previous, _row, git) => {
      if (!input.stopped) throw new HandoffError("INVALID_INPUT", "Hãy kiểm tra phiên cũ đã dừng chỉnh sửa.");
      if (!["pending", "ready"].includes(previous.state) || !previous.snapshot || !previous.from) {
        throw new HandoffError("CONFLICT", "Task đang ở trạng thái khác.", previous);
      }
      this.doing(task);
      const target = cancel ? previous.from : input.target;
      if (!target || !this.agent(target)) throw new HandoffError("INVALID_INPUT", "Chọn một agent hợp lệ.");
      this.requireGit(git);
      this.db.query("UPDATE tasks SET assignee=?,updated=? WHERE project=? AND id=?")
        .run(target, Date.now(), this.project, task.id);
      return {
        state: "ready", from: previous.from, target, snapshot: { ...previous.snapshot, git },
        git, action: cancel ? "handoff canceled" : "handoff confirmed",
      };
    });
  }

  resume(who: string, input: HandoffRequest & { token: string }): HandoffResult {
    const hash = tokenHash(input.token);
    return this.command(who, "mcp", input, "resume", [hash], (task, previous, _row, git) => {
      this.editAllowed(who);
      this.doing(task);
      if (previous.state !== "ready" || !previous.snapshot || !previous.from) {
        throw new HandoffError("CONFLICT", "Task chưa sẵn sàng tiếp tục.", previous);
      }
      if (previous.target !== who || task.assignee !== who) throw new HandoffError("FORBIDDEN", "Bạn không phải agent được nhận.");
      this.requireGit(git);
      if (git.mode !== previous.snapshot.git.mode ||
          (git.mode === "worktree" && (git.head !== previous.snapshot.git.head || git.path !== previous.snapshot.git.path))) {
        throw new HandoffError("WORKTREE_BLOCKED", "Worktree hoặc HEAD đã thay đổi. Yêu cầu người điều phối xác nhận lại.");
      }
      return {
        state: "active", from: previous.from, target: who, snapshot: previous.snapshot,
        action: "handoff resumed", git, leaseHash: hash,
      };
    });
  }

  checkLease(task: Task, who: string, capability?: HandoffLease, row = this.row(task.id)): void {
    if (!isHandoffOpen(row?.state)) return;
    if (!row || row.state !== "active" || row.target_agent !== who || task.assignee !== who ||
        !this.agent(who) || capability?.expectedRevision !== row.revision) {
      throw new HandoffError("CONFLICT", "Task cần đúng phiên bàn giao đang hoạt động.", summary(row));
    }
    const supplied = tokenHash(capability.token);
    if (!row.lease_hash || !timingSafeEqual(Buffer.from(supplied), Buffer.from(row.lease_hash))) {
      throw new HandoffError("FORBIDDEN", "Mã phiên bàn giao không hợp lệ.");
    }
  }

  close(who: string, input: HandoffRequest & { stopped: boolean; reason: string }, move: (column: string) => void): HandoffResult {
    const reason = noteText(input.reason);
    return this.command(who, "ui", input, "close", [input.stopped, reason], (_task, previous) => {
      if (!input.stopped) throw new HandoffError("INVALID_INPUT", "Hãy kiểm tra phiên cũ đã dừng chỉnh sửa.");
      if (!isHandoffOpen(previous.state) || !previous.from || !previous.snapshot) {
        throw new HandoffError("CONFLICT", "Task không có bàn giao đang mở.", previous);
      }
      const column = colByRole(this.store.meta().columns, ROLE_CLOSED);
      if (!column) throw new HandoffError("CONFLICT", "Bảng chưa có cột Không thực hiện.");
      move(column.id);
      return { state: "inactive", from: previous.from, target: previous.target, snapshot: previous.snapshot, action: "handoff closed", reason };
    });
  }

  finish(
    who: string, input: HandoffRequest & { token: string }, fields: unknown, finishTask: () => void,
  ): HandoffResult {
    return this.command(who, "mcp", input, "finish", [tokenHash(input.token), fields], (task, previous, row) => {
      if (previous.state !== "active" || !previous.snapshot || !previous.from) {
        throw new HandoffError("CONFLICT", "Task không có phiên đang hoạt động.", previous);
      }
      this.checkLease(task, who, input, row);
      finishTask();
      return { state: "inactive", from: previous.from, target: who, snapshot: previous.snapshot, action: "handoff finished" };
    });
  }

  reopen(who: string, task: Task, target: string): void {
    const previous = this.get(task.id);
    if (previous.state !== "inactive" || !previous.snapshot || !previous.from) return;
    if (!this.agent(target)) throw new HandoffError("INVALID_INPUT", "Chọn agent trước khi đưa task trở lại Đang làm.");
    this.write(who, "ui", task.id, () => ({
      result: this.record(task.id, previous.revision + 1, who, {
        state: "ready", from: previous.from!, target,
        snapshot: task.worktree ? previous.snapshot! : { ...previous.snapshot!, git: snapshotGit(task) },
        action: "handoff reopened",
      }),
      action: "handoff reopened", detail: target,
    }));
  }

  revokeMember(who: string, agent: string): void {
    const rows = this.db.query<{ project: string; task_id: string }, [string]>(
      "SELECT project,task_id FROM task_handoffs WHERE target_agent=? AND state IN ('ready','active')",
    ).all(agent);
    for (const row of rows) {
      const handoffs = new TaskHandoffs(this.store.kdb.project(row.project));
      const previous = handoffs.get(row.task_id);
      handoffs.write(who, "ui", row.task_id, () => {
        this.db.query("UPDATE tasks SET assignee='',updated=? WHERE project=? AND id=?").run(Date.now(), row.project, row.task_id);
        return {
          result: handoffs.record(row.task_id, previous.revision + 1, who, {
            state: "pending", from: agent, snapshot: previous.snapshot!, action: "handoff revoked",
            reason: `Agent ${agent} không còn là thành viên có quyền nhận task.`,
          }),
          action: "handoff revoked", detail: agent,
        };
      });
    }
  }
}
