import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { LEGACY_DATA_DIR, PROJECT_DATA_DIR } from "../shared/brand";
import {
  DATE_RE,
  NAME_RE,
  PERM_NAMES,
  PRIORITIES,
  ROLE_CLOSED,
  ROLE_DONE,
  ROLE_PENDING_MERGE,
  approvedTaskColumn,
  canMergeTask,
  colByRole,
  colRole,
  defaultPerms,
  doneColumn,
  finishedSet,
  needsTaskMerge,
  startColumn,
} from "../shared/constants";
import type {
  Anchor,
  Board,
  Check,
  Column,
  Comment,
  CommentInput,
  Event,
  HandoffGit,
  HandoffLease,
  Label,
  Member,
  MoveInput,
  PlanInput,
  Project,
  RenameInput,
  Settings,
  Task,
  TaskInput,
  TaskPatch,
  TaskWorktreeStatus,
} from "../shared/types";
import type { TaskManagerDB } from "./db";
import { setPlanOnStore } from "./plans";
import { HandoffError, isHandoffOpen, TaskHandoffs } from "./handoffs";

const TASK_COLS =
  `id,title,descr,col,priority,assignee,due,labels,checklist,pos,created,updated,link,human,parent,plan,plan_status,plan_version,plan_path,plan_approved,plan_updated,branch,commit_message,worktree,merged`;

const COMMENT_COLS =
  `id,who,text,t,quote,prefix,suffix,section,plan_version,reply_to,resolved`;

interface TaskRow {
  id: string;
  title: string;
  descr: string;
  col: string;
  priority: string;
  assignee: string;
  due: string;
  labels: string;
  checklist: string;
  pos: number;
  created: number;
  updated: number;
  link: string;
  human: number;
  parent: string;
  plan: string;
  plan_status: string;
  plan_version: number;
  plan_path: string;
  plan_approved: number;
  plan_updated: number;
  branch: string;
  commit_message: string;
  worktree: string;
  merged: number;
}

interface CommentRow {
  task_id?: string;
  id: number;
  who: string;
  text: string;
  t: number;
  quote: string;
  prefix: string;
  suffix: string;
  section: string;
  plan_version: number;
  reply_to: number;
  resolved: number;
}

export function isHTMLPlan(s: string): boolean {
  const head = s.slice(0, 64).trim().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html");
}

export function putMeta(db: Database, key: string, value: unknown): void {
  db.query(
    `INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`
  ).run(key, JSON.stringify(value));
}

export function getSettings(db: Database, pid: string): Settings {
  const row = db
    .query(`SELECT value FROM meta WHERE key=?`)
    .get(`settings:${pid}`) as { value: string } | null;
  if (!row) {
    throw new Error(`settings missing for project ${JSON.stringify(pid)}`);
  }
  const parsed = JSON.parse(row.value) as Partial<Settings>;
  const projRow = db
    .query(`SELECT name FROM projects WHERE id=?`)
    .get(pid) as { name: string } | null;
  return {
    board: projRow ? projRow.name : pid,
    prefix: parsed.prefix ?? "KB",
    defaultCol: parsed.defaultCol ?? "todo",
    defaultAssignee: parsed.defaultAssignee ?? "",
    archiveDays: parsed.archiveDays ?? 0,
    ...(parsed.planStorage ? { planStorage: parsed.planStorage } : {}),
    ...(parsed.ticketStorage ? { ticketStorage: parsed.ticketStorage } : {}),
    ...(parsed.baseBranch ? { baseBranch: parsed.baseBranch } : {}),
    ...(parsed.allowMergeToBase ? { allowMergeToBase: true } : {}),
    ...(parsed.useWorktrees ? { useWorktrees: true } : {}),
    me: parsed.me ?? "",
    perms: parsed.perms ?? {},
  };
}

export function getColumns(db: Database, pid: string): Column[] {
  const rows = db
    .query(`SELECT id,name,color,wip,role FROM columns WHERE project=? ORDER BY pos`)
    .all(pid) as Array<{ id: string; name: string; color: string; wip: number; role: string }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color,
    ...(r.wip ? { wip: r.wip } : {}),
    role: r.role,
  }));
}

export function insertColumn(db: Database, pid: string, c: Column, pos: number): void {
  db.query(`INSERT INTO columns(project,id,name,color,wip,pos,role) VALUES (?,?,?,?,?,?,?)`).run(
    pid,
    c.id,
    c.name,
    c.color,
    Math.max(c.wip ?? 0, 0),
    pos,
    c.role ?? ""
  );
}

export function checkRoles(cols: Column[]): void {
  const seen = new Map<string, string>();
  for (const c of cols) {
    if (!c.role) continue;
    if (c.role !== ROLE_DONE && c.role !== ROLE_CLOSED && c.role !== ROLE_PENDING_MERGE) {
      throw new Error(
        `column ${JSON.stringify(c.name)}: unknown role ${JSON.stringify(c.role)}; valid: done, closed, pending_merge, or empty`
      );
    }
    const other = seen.get(c.role);
    if (other !== undefined) {
      throw new Error(
        `only one ${c.role} column allowed (${JSON.stringify(other)} and ${JSON.stringify(c.name)})`
      );
    }
    seen.set(c.role, c.name);
  }
}

export function getMembers(db: Database): Member[] {
  const rows = db
    .query(`SELECT name,color,agent,icon FROM members ORDER BY pos, name`)
    .all() as Array<{ name: string; color: string; agent: number; icon: string }>;
  return rows.map((r) => ({
    name: r.name,
    color: r.color,
    ...(r.agent ? { agent: true } : {}),
    ...(r.icon ? { icon: r.icon } : {}),
  }));
}

export function getLabels(db: Database, pid: string, tasks: Task[] = []): Label[] {
  const rows = db
    .query(`SELECT name,color FROM labels WHERE project=? ORDER BY pos, name`)
    .all(pid) as Array<{ name: string; color: string }>;
  return rows.map((r) => {
    let count = 0;
    for (const t of tasks) {
      if (t.labels.includes(r.name)) count++;
    }
    return { name: r.name, color: r.color, tasks: count };
  });
}

function rowToComment(r: CommentRow): Comment {
  return {
    id: r.id,
    who: r.who,
    text: r.text,
    t: r.t,
    ...(r.quote ? { quote: r.quote } : {}),
    ...(r.prefix ? { prefix: r.prefix } : {}),
    ...(r.suffix ? { suffix: r.suffix } : {}),
    ...(r.section ? { section: r.section } : {}),
    ...(r.plan_version ? { planVersion: r.plan_version } : {}),
    ...(r.reply_to ? { replyTo: r.reply_to } : {}),
    ...(r.resolved ? { resolved: true } : {}),
  };
}

function rowToTask(r: TaskRow): Task {
  let labels: string[] = [];
  let checklist: Check[] = [];
  try {
    const parsed = JSON.parse(r.labels);
    if (Array.isArray(parsed)) labels = parsed;
  } catch {
    labels = [];
  }
  try {
    const parsed = JSON.parse(r.checklist);
    if (Array.isArray(parsed)) checklist = parsed;
  } catch {
    checklist = [];
  }
  const html = isHTMLPlan(r.plan);
  return {
    id: r.id,
    title: r.title,
    description: r.descr,
    column: r.col,
    priority: r.priority,
    ...(r.assignee ? { assignee: r.assignee } : {}),
    ...(r.due ? { due: r.due } : {}),
    ...(r.link ? { link: r.link } : {}),
    ...(r.human ? { human: true } : {}),
    ...(r.parent ? { parent: r.parent } : {}),
    ...(r.plan ? { plan: r.plan } : {}),
    ...(r.plan_status ? { planStatus: r.plan_status } : {}),
    ...(r.plan_version ? { planVersion: r.plan_version } : {}),
    ...(html ? { planFormat: "html" } : {}),
    ...(r.plan_path ? { planPath: r.plan_path } : {}),
    ...(r.plan_approved ? { planApproved: r.plan_approved } : {}),
    ...(r.plan_updated ? { planUpdated: r.plan_updated } : {}),
    ...(r.branch ? { branch: r.branch } : {}),
    ...(r.commit_message ? { commitMessage: r.commit_message } : {}),
    ...(r.worktree ? { worktree: r.worktree } : {}),
    ...(r.merged ? { merged: true } : {}),
    labels,
    checklist,
    comments: [],
    pos: r.pos,
    created: r.created,
    updated: r.updated,
  };
}

export function getTasks(db: Database, pid: string, withComments: boolean): Task[] {
  const rows = db
    .query(`SELECT ${TASK_COLS} FROM tasks WHERE project=? ORDER BY pos`)
    .all(pid) as TaskRow[];
  const tasks = rows.map(rowToTask);
  if (!withComments) return tasks;

  const byId = new Map<string, Task>();
  for (const t of tasks) byId.set(t.id, t);

  const crows = db
    .query(`SELECT task_id,${COMMENT_COLS} FROM comments WHERE project=? ORDER BY id`)
    .all(pid) as CommentRow[];
  for (const cr of crows) {
    if (cr.task_id) {
      byId.get(cr.task_id)?.comments.push(rowToComment(cr));
    }
  }
  return tasks;
}

export function getTask(db: Database, pid: string, id: string): Task {
  const row = db
    .query(`SELECT ${TASK_COLS} FROM tasks WHERE project=? AND id=?`)
    .get(pid, id) as TaskRow | null;
  if (!row) {
    throw new Error(`task ${JSON.stringify(id)} not found`);
  }
  const task = rowToTask(row);
  const crows = db
    .query(`SELECT ${COMMENT_COLS} FROM comments WHERE project=? AND task_id=? ORDER BY id`)
    .all(pid, id) as CommentRow[];
  task.comments = crows.map(rowToComment);
  return task;
}

export function checkPriority(p: string): void {
  if (!(PRIORITIES as readonly string[]).includes(p)) {
    throw new Error(`unknown priority ${JSON.stringify(p)}; valid: ${PRIORITIES.join(", ")}`);
  }
}

export function checkLink(link: string): void {
  if (!link) return;
  try {
    const u = new URL(link);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.host) {
      throw new Error("bad protocol");
    }
  } catch {
    throw new Error(`link must be an http(s) URL, got ${JSON.stringify(link)}`);
  }
}

export function checkDue(due: string): void {
  if (due && !DATE_RE.test(due)) {
    throw new Error(`due must be YYYY-MM-DD, got ${JSON.stringify(due)}`);
  }
}

export function archived(t: Task, st: Settings, finished: Set<string>): boolean {
  return (
    st.archiveDays > 0 &&
    finished.has(t.column) &&
    Date.now() - t.updated > st.archiveDays * 86_400_000
  );
}

interface Domain {
  st: Settings;
  cols: Column[];
  members: Member[];
  labels: Set<string>;
}

export function checkImportParents(tasks: Task[]): void {
  const parentMap = new Map<string, string>();
  for (const t of tasks) {
    parentMap.set(t.id, t.parent ?? "");
  }
  for (const t of tasks) {
    if (!t.parent) continue;
    if (t.parent === t.id) {
      throw new Error(`task ${t.id}: a task can't be its own parent`);
    }
    if (!parentMap.has(t.parent)) {
      throw new Error(`task ${t.id}: parent ${t.parent} is not in the import`);
    }
    if (parentMap.get(t.parent) !== "") {
      throw new Error(
        `task ${t.id}: parent ${t.parent} is itself a sub-task; sub-tasks are one level deep`
      );
    }
  }
}

function normWhitespace(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

function clampRunes(s: string, max: number, fromTail: boolean): string {
  const chars = [...normWhitespace(s)];
  if (chars.length <= max) return chars.join("");
  return fromTail ? chars.slice(chars.length - max).join("") : chars.slice(0, max).join("");
}

export function cleanAnchor(a: Anchor): Anchor {
  const quote = normWhitespace(a.quote ?? "");
  if (!quote) {
    throw new Error("anchor needs the quoted text");
  }
  if ([...quote].length > 500) {
    throw new Error("the selected passage is too long (500 characters at most): select less");
  }
  return {
    quote,
    prefix: clampRunes(a.prefix ?? "", 64, true),
    suffix: clampRunes(a.suffix ?? "", 64, false),
    section: clampRunes(a.section ?? "", 200, false),
  };
}

export class ProjectStore {
  readonly kdb: TaskManagerDB;
  readonly pid: string;
  readonly handoffs: TaskHandoffs;
  private mcpLeases?: ReadonlyMap<string, HandoffLease>;

  constructor(kdb: TaskManagerDB, pid: string) {
    this.kdb = kdb;
    this.pid = pid;
    this.handoffs = new TaskHandoffs(this);
  }

  get db(): Database {
    return this.kdb.db;
  }

  projectID(): string {
    return this.pid;
  }

  board(): Board {
    return this.loadBoard(true);
  }

  meta(): Board {
    return this.loadBoard(false);
  }

  private loadBoard(full: boolean): Board {
    const prow = this.db
      .query(`SELECT id,name,dir,created FROM projects WHERE id=?`)
      .get(this.pid) as { id: string; name: string; dir: string; created: number } | null;
    if (!prow) {
      throw new Error(`project ${JSON.stringify(this.pid)} not found`);
    }
    const project: Project = {
      id: prow.id,
      name: prow.name,
      ...(prow.dir ? { dir: prow.dir } : {}),
      created: prow.created,
    };
    const settings = getSettings(this.db, this.pid);
    settings.me = this.kdb.me();
    const columns = getColumns(this.db, this.pid);
    const members = getMembers(this.db);

    if (!full) {
      const trows = this.db
        .query(`SELECT id,labels FROM tasks WHERE project=? ORDER BY pos`)
        .all(this.pid) as Array<{ id: string; labels: string }>;
      const stubTasks: Task[] = trows.map((r) => ({
        id: r.id,
        title: "",
        description: "",
        column: "",
        priority: "medium",
        labels: JSON.parse(r.labels) as string[],
        checklist: [],
        comments: [],
        pos: 0,
        created: 0,
        updated: 0,
      }));
      return {
        project,
        settings,
        columns,
        members,
        labels: getLabels(this.db, this.pid, stubTasks),
        priorities: [...PRIORITIES],
        tasks: [],
        events: [],
        seen: {},
        db: this.kdb.path,
      };
    }

    this.kdb.refreshPlans(this.pid);
    const tasks = this.attachHandoffs(getTasks(this.db, this.pid, true));
    const labels = getLabels(this.db, this.pid, tasks);
    const events = this.events(60);

    return {
      project,
      settings,
      columns,
      members,
      labels,
      priorities: [...PRIORITIES],
      tasks,
      events,
      seen: this.kdb.seenCopy(),
      db: this.kdb.path,
    };
  }

  tasks(): Task[] {
    return this.attachHandoffs(getTasks(this.db, this.pid, false));
  }

  task(id: string): Task {
    const task = getTask(this.db, this.pid, id);
    const handoff = this.handoffs.get(id);
    return handoff.state === "legacy" ? task : { ...task, handoff };
  }

  private attachHandoffs(tasks: Task[]): Task[] {
    const byId = this.handoffs.list();
    return tasks.map((task) => {
      const handoff = byId.get(task.id);
      return handoff ? { ...task, handoff } : task;
    });
  }

  withHandoffLeases<T>(leases: ReadonlyMap<string, HandoffLease>, fn: () => T): T {
    const previous = this.mcpLeases;
    this.mcpLeases = leases;
    try {
      return this.kdb.atomic(fn);
    } finally {
      this.mcpLeases = previous;
    }
  }

  private guardHandoffWrite(who: string, via: string, id: string, comment = false): void {
    if (via !== "mcp") return;
    const handoff = this.handoffs.get(id);
    if (handoff.state === "legacy" || (handoff.state === "inactive" && comment)) return;
    if (handoff.state === "inactive") {
      throw new HandoffError("CONFLICT", "Task đã rời luồng thực thi.", handoff);
    }
    this.handoffs.checkLease(getTask(this.db, this.pid, id), who, this.mcpLeases?.get(id));
  }

  private protectHandoff(id: string): void {
    const handoff = this.handoffs.get(id);
    if (isHandoffOpen(handoff.state)) {
      throw new HandoffError("CONFLICT", "Task đang trong luồng bàn giao. Dùng thao tác bàn giao tương ứng.", handoff);
    }
  }

  hasOpenHandoffs(): boolean {
    return Boolean(this.db.query("SELECT 1 FROM task_handoffs WHERE project=? AND state!='inactive' LIMIT 1").get(this.pid));
  }

  private protectHandoffProject(): void {
    if (this.hasOpenHandoffs()) throw new HandoffError("CONFLICT", "Dự án có task đang bàn giao hoặc giữ phiên.");
  }

  moveHandoffTask(id: string, column: string): void {
    const pos = this.newPos(column, "", id);
    this.db.query("UPDATE tasks SET col=?,pos=?,updated=? WHERE project=? AND id=?")
      .run(column, pos, Date.now(), this.pid, id);
  }

  completionCommitMessage(task: Task, requested?: string): string {
    const configured = requested?.trim() || task.commitMessage?.trim();
    if (configured) return configured;

    const branch = task.branch?.trim();
    const dir = branch && this.kdb.projects().find((project) => project.id === this.pid)?.dir;
    if (dir && existsSync(dir)) {
      try {
        const base = this.resolveParentBranch(task);
        const log = this.git(dir, ["log", "-1", "--format=%B", `refs/heads/${base}..refs/heads/${branch}`, "--"]);
        if (log.ok && log.stdout) return log.stdout;
      } catch {
        // A project can complete tasks even when Git is unavailable.
      }
    }
    return `${task.id}: ${task.title}`;
  }

  finishHandoffTask(who: string, id: string, column: string, text: string, link?: string, commitMessage?: string): void {
    if (link) checkLink(link);
    const task = getTask(this.db, this.pid, id);
    this.moveHandoffTask(id, column);
    this.db.query("UPDATE tasks SET link=?,commit_message=? WHERE project=? AND id=?").run(
      link || task.link || "", this.completionCommitMessage(task, commitMessage), this.pid, id,
    );
    this.db.query("INSERT INTO comments(project,task_id,who,text,t) VALUES (?,?,?,?,?)")
      .run(this.pid, id, who, text, Date.now());
  }

  counts(): { open: number; total: number } {
    const cols = getColumns(this.db, this.pid);
    const fin = finishedSet(cols);
    const rows = this.db
      .query(`SELECT col,count(*) AS n FROM tasks WHERE project=? GROUP BY col`)
      .all(this.pid) as Array<{ col: string; n: number }>;
    let open = 0;
    let total = 0;
    for (const r of rows) {
      total += r.n;
      if (!fin.has(r.col)) open += r.n;
    }
    return { open, total };
  }

  events(limit: number): Event[] {
    const rows = this.db
      .query(
        `SELECT id,t,who,via,action,task_id,detail FROM events WHERE project=? ORDER BY id DESC LIMIT ?`
      )
      .all(this.pid, limit) as Array<{
      id: number;
      t: number;
      who: string;
      via: string;
      action: string;
      task_id: string;
      detail: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      t: r.t,
      who: r.who,
      via: r.via,
      action: r.action,
      ...(r.task_id ? { taskId: r.task_id } : {}),
      ...(r.detail ? { detail: r.detail } : {}),
    }));
  }

  countUnreadActivity(after: number, through: number): number {
    if (after >= through) return 0;
    return this.db.query<{ total: number }, [string, number, number]>(
      "SELECT COUNT(*) AS total FROM events WHERE project=? AND id>? AND id<=?",
    ).get(this.pid, after, through)?.total ?? 0;
  }

  protected write<T>(who: string, via: string, fn: () => { event: Omit<Event, "id" | "t" | "who" | "via">; result?: T }): T {
    return this.kdb.write(() => {
      const { event, result } = fn();
      return {
        pid: this.pid,
        event: {
          id: 0,
          t: 0,
          who,
          via,
          ...event,
        },
        result,
      };
    });
  }

  private loadDomain(): Domain {
    const st = getSettings(this.db, this.pid);
    const cols = getColumns(this.db, this.pid);
    const members = getMembers(this.db);
    const ls = getLabels(this.db, this.pid);
    return {
      st,
      cols,
      members,
      labels: new Set(ls.map((l) => l.name)),
    };
  }

  private checkCol(d: Domain, id: string): void {
    const ids = d.cols.map((c) => c.id);
    if (!ids.includes(id)) {
      throw new Error(`unknown column ${JSON.stringify(id)}; valid: ${ids.join(", ")}`);
    }
  }

  private checkAssignee(d: Domain, name: string): void {
    if (!name) return;
    if (!d.members.some((m) => m.name === name)) {
      throw new Error(
        `unknown assignee ${JSON.stringify(name)}; valid: ${d.members.map((m) => m.name).join(", ")}`
      );
    }
  }

  private isAgent(d: Domain, name: string): boolean {
    return d.members.some((m) => m.name === name && Boolean(m.agent));
  }

  private checkLabels(d: Domain, ls: string[]): void {
    const valid = [...d.labels].sort().join(", ");
    for (const l of ls) {
      if (!d.labels.has(l)) {
        throw new Error(
          `unknown label ${JSON.stringify(l)}; valid: ${valid} (ask a human to add new labels in Settings)`
        );
      }
    }
  }

  private newPos(col: string, before = "", self = ""): number {
    const rows = this.db
      .query(`SELECT id,pos FROM tasks WHERE project=? AND col=? AND id<>? ORDER BY pos`)
      .all(this.pid, col, self) as Array<{ id: string; pos: number }>;
    if (!before) {
      if (rows.length === 0) return 0;
      return rows[rows.length - 1].pos + 1;
    }
    const idx = rows.findIndex((r) => r.id === before);
    if (idx < 0) {
      throw new Error(`task ${JSON.stringify(before)} is not in column ${JSON.stringify(col)}`);
    }
    const prev = idx > 0 ? rows[idx - 1].pos : rows[idx].pos - 1;
    return (prev + rows[idx].pos) / 2;
  }

  private checkParent(self: string, parent: string): void {
    if (!parent) return;
    if (parent === self) {
      throw new Error("a task can't be its own parent");
    }
    let p: Task;
    try {
      p = getTask(this.db, this.pid, parent);
    } catch (err) {
      throw new Error(`parent: ${(err as Error).message}`);
    }
    if (p.parent) {
      throw new Error(
        `${p.id} is itself a sub-task of ${p.parent}; sub-tasks are one level deep, so use ${p.parent} as the parent`
      );
    }
    if (self) {
      const row = this.db
        .query(`SELECT count(*) AS n FROM tasks WHERE project=? AND parent=?`)
        .get(this.pid, self) as { n: number };
      if (row.n > 0) {
        throw new Error(`${self} has ${row.n} sub-task(s), so it can't become a sub-task itself`);
      }
    }
  }

  private insertTask(t: Task): void {
    this.db
      .query(
        `INSERT INTO tasks(project,${TASK_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        this.pid,
        t.id,
        t.title,
        t.description,
        t.column,
        t.priority,
        t.assignee ?? "",
        t.due ?? "",
        JSON.stringify(t.labels),
        JSON.stringify(t.checklist),
        t.pos,
        t.created,
        t.updated,
        t.link ?? "",
        t.human ? 1 : 0,
        t.parent ?? "",
        t.plan ?? "",
        t.planStatus ?? "",
        t.planVersion ?? 0,
        t.planPath ?? "",
        t.planApproved ?? 0,
        t.planUpdated ?? 0,
        t.branch ?? "",
        t.commitMessage ?? "",
        t.worktree ?? "",
        t.merged ? 1 : 0
      );
  }

  createTask(who: string, via: string, input: TaskInput): Task {
    return this.write(who, via, () => {
      const d = this.loadDomain();
      const title = (input.title ?? "").trim();
      if (!title) {
        throw new Error("title is required");
      }
      let column = input.column ?? "";
      if (!column) {
        column = d.st.defaultCol;
        if (!d.cols.some((c) => c.id === column && c.role !== ROLE_PENDING_MERGE)) {
          column = startColumn(d.cols)?.id ?? d.cols[0].id;
        }
      }
      const priority = input.priority || "medium";
      let assignee = input.assignee ?? "";
      if (!assignee && via === "ui") {
        assignee = d.st.defaultAssignee;
      }
      const human = Boolean(input.human);
      if (human && this.isAgent(d, assignee)) {
        assignee = "";
      }
      const labels = input.labels ?? [];
      const parent = (input.parent ?? "").trim();
      if (parent) {
        this.guardHandoffWrite(who, via, parent);
        if (via !== "mcp") this.protectHandoff(parent);
      }
      const due = input.due ?? "";
      const link = input.link ?? "";

      this.checkCol(d, column);
      if (d.cols.find((c) => c.id === column)?.role === ROLE_PENDING_MERGE) {
        throw new Error("Task mới cần qua bước duyệt trước khi vào Chờ merge.");
      }
      checkPriority(priority);
      this.checkAssignee(d, assignee);
      this.checkLabels(d, labels);
      checkDue(due);
      checkLink(link);
      this.checkParent("", parent);

      let seq = 0;
      const seqRow = this.db
        .query(`SELECT value FROM meta WHERE key=?`)
        .get(`seq:${this.pid}`) as { value: string } | null;
      if (seqRow) {
        seq = Number(JSON.parse(seqRow.value)) || 0;
      }
      seq += 1;
      putMeta(this.db, `seq:${this.pid}`, seq);

      const pos = this.newPos(column, "", "");
      const checklist: Check[] = [];
      for (const rawItem of input.checklist ?? []) {
        const text = rawItem.trim();
        if (text) checklist.push({ text, done: false });
      }
      const now = Date.now();
      const branch = (input.branch ?? "").trim();
      if (branch) this.validateBranchName(branch);
      const commitMessage = (input.commitMessage ?? "").trim();
      const task: Task = {
        id: `${d.st.prefix}-${seq}`,
        title,
        description: input.description ?? "",
        column,
        priority,
        ...(assignee ? { assignee } : {}),
        ...(due ? { due } : {}),
        ...(link ? { link } : {}),
        ...(branch ? { branch } : {}),
        ...(commitMessage ? { commitMessage } : {}),
        ...(human ? { human: true } : {}),
        ...(parent ? { parent } : {}),
        labels,
        checklist,
        comments: [],
        pos,
        created: now,
        updated: now,
      };
      this.insertTask(task);
      return {
        event: { action: "created", taskId: task.id, detail: task.title },
        result: task,
      };
    });
  }

  updateTask(who: string, via: string, patch: TaskPatch): Task {
    return this.write(who, via, () => {
      const d = this.loadDomain();
      const t = getTask(this.db, this.pid, patch.id);
      this.guardHandoffWrite(who, via, t.id);
      if ((patch.assignee !== undefined && patch.assignee !== (t.assignee ?? "")) ||
          (patch.branch !== undefined && patch.branch.trim() !== (t.branch ?? "")) ||
          (patch.human !== undefined && patch.human !== Boolean(t.human)) ||
          (patch.parent !== undefined && patch.parent.trim() !== (t.parent ?? ""))) {
        this.protectHandoff(t.id);
      }
      if (patch.parent !== undefined && patch.parent.trim() !== (t.parent ?? "")) {
        for (const parent of [t.parent, patch.parent.trim()]) {
          if (!parent) continue;
          this.guardHandoffWrite(who, via, parent);
          if (via !== "mcp") this.protectHandoff(parent);
        }
      }
      const changed: string[] = [];

      if (patch.title !== undefined) {
        if (!patch.title.trim()) {
          throw new Error("title cannot be empty");
        }
        t.title = patch.title;
        changed.push("title");
      }
      if (patch.description !== undefined) {
        t.description = patch.description;
        changed.push("description");
      }
      if (patch.priority !== undefined) {
        checkPriority(patch.priority);
        t.priority = patch.priority;
        changed.push("priority");
      }
      if (patch.assignee !== undefined) {
        this.checkAssignee(d, patch.assignee);
        t.assignee = patch.assignee || undefined;
        changed.push("assignee");
      }
      if (patch.due !== undefined) {
        checkDue(patch.due);
        t.due = patch.due || undefined;
        changed.push("due date");
      }
      if (patch.link !== undefined) {
        checkLink(patch.link);
        t.link = patch.link || undefined;
        changed.push("link");
      }
      if (patch.branch !== undefined && patch.branch.trim() !== (t.branch ?? "")) {
        if (t.worktree) {
          throw new Error(`Không thể đổi nhánh của ${t.id} khi task còn gắn với worktree (${t.worktree}).`);
        }
        const nextBranch = patch.branch.trim();
        if (nextBranch) this.validateBranchName(nextBranch);
        t.branch = nextBranch || undefined;
        changed.push("branch");
      }
      if (patch.commitMessage !== undefined && patch.commitMessage.trim() !== (t.commitMessage ?? "")) {
        t.commitMessage = patch.commitMessage.trim() || undefined;
        changed.push("commitMessage");
      }
      if (patch.human !== undefined) {
        t.human = patch.human;
        changed.push(t.human ? "marked human-only" : "opened to agents");
        if (t.human && t.assignee && this.isAgent(d, t.assignee) && patch.assignee === undefined) {
          t.assignee = undefined;
          changed.push("unassigned agent");
        }
      }
      if (t.human && t.assignee && this.isAgent(d, t.assignee)) {
        throw new Error(
          `${t.id} is human-only; it can't be assigned to agent ${JSON.stringify(t.assignee)}`
        );
      }
      if (patch.labels !== undefined) {
        this.checkLabels(d, patch.labels);
        t.labels = patch.labels;
        changed.push("labels");
      }
      if (patch.checklist !== undefined) {
        t.checklist = patch.checklist;
        changed.push("checklist");
      }
      if (patch.parent !== undefined) {
        const np = patch.parent.trim();
        this.checkParent(t.id, np);
        if (np !== (t.parent ?? "")) {
          t.parent = np || undefined;
          changed.push(np ? `parent → ${np}` : "made top-level");
        }
      }
      if (changed.length === 0) {
        throw new Error("nothing to update");
      }

      t.updated = Date.now();
      this.db
        .query(
          `UPDATE tasks SET title=?,descr=?,priority=?,assignee=?,due=?,link=?,branch=?,commit_message=?,human=?,labels=?,checklist=?,parent=?,updated=? WHERE project=? AND id=?`
        )
        .run(
          t.title,
          t.description,
          t.priority,
          t.assignee ?? "",
          t.due ?? "",
          t.link ?? "",
          t.branch ?? "",
          t.commitMessage ?? "",
          t.human ? 1 : 0,
          JSON.stringify(t.labels),
          JSON.stringify(t.checklist),
          t.parent ?? "",
          t.updated,
          this.pid,
          t.id
        );

      return {
        event: { action: "updated", taskId: t.id, detail: changed.join(", ") },
        result: t,
      };
    });
  }

  moveTask(who: string, via: string, input: MoveInput): Task {
    return this.write(who, via, () => {
      const d = this.loadDomain();
      this.checkCol(d, input.column);
      const t = getTask(this.db, this.pid, input.id);
      const from = t.column;
      this.guardHandoffWrite(who, via, input.id);
      const requested = d.cols.find((column) => column.id === input.column)!;
      if (requested.role === ROLE_PENDING_MERGE && from !== requested.id && !needsTaskMerge(t, d.st)) {
        throw new Error("Chỉ task còn nhánh cần merge mới có thể vào cột Chờ merge.");
      }
      const destination = from !== requested.id && doneColumn(d.cols)?.id === requested.id
        ? approvedTaskColumn(d.cols, d.st, t) ?? requested
        : requested;
      if (requested.id !== destination.id && from === destination.id) {
        throw new Error("Hãy merge nhánh để chuyển task sang Hoàn thành.");
      }
      if (from !== destination.id) this.protectHandoff(input.id);
      if (via === "ui" && from !== destination.id && colByRole(d.cols, "in_progress")?.id === destination.id) {
        this.handoffs.reopen(who, t, t.assignee ?? "");
      }
      const before = destination.id === input.column ? input.before ?? "" : "";
      t.pos = this.newPos(destination.id, before, t.id);
      t.column = destination.id;
      t.updated = Date.now();
      const role = colRole(d.cols, d.cols.indexOf(destination));
      if (role === "review" || role === ROLE_DONE || role === ROLE_PENDING_MERGE) {
        t.commitMessage = this.completionCommitMessage(t);
      }
      this.db
        .query(`UPDATE tasks SET col=?,pos=?,updated=?,commit_message=? WHERE project=? AND id=?`)
        .run(t.column, t.pos, t.updated, t.commitMessage ?? "", this.pid, t.id);

      if (from === destination.id) {
        return {
          event: { action: "reordered", taskId: t.id },
          result: t,
        };
      }
      return {
        event: { action: "moved", taskId: t.id, detail: `→ ${destination.name}` },
        result: t,
      };
    });
  }

  startTask(agent: string, id: string, column: string, note?: string, requireWorktree = false): { task: Task; worktreeInfo?: string } {
    return this.write(agent, "mcp", () => {
      const handoff = this.handoffs.get(id);
      if (handoff.state !== "legacy") {
        throw new HandoffError("CONFLICT", handoff.state === "ready"
          ? "Task sẵn sàng tiếp tục. Dùng resume_task."
          : "Task đang được quản lý qua luồng bàn giao.", handoff);
      }
      const d = this.loadDomain();
      const t = getTask(this.db, this.pid, id);
      if (t.assignee && t.assignee !== agent) {
        throw new Error(`${t.id} is assigned to ${t.assignee}; ask the user before taking it over`);
      }
      this.checkCol(d, column);
      this.checkAssignee(d, agent);

      const wt = requireWorktree || d.st.useWorktrees ? this.ensureTaskWorktree(t, !requireWorktree) : undefined;
      const changed = t.assignee !== agent || t.column !== column || Boolean(note);
      if (changed) {
        const pos = t.column === column ? t.pos : this.newPos(column, "", id);
        const now = Date.now();
        this.db.query(`UPDATE tasks SET assignee=?,col=?,pos=?,updated=? WHERE project=? AND id=?`)
          .run(agent, column, pos, now, this.pid, id);
        if (note) {
          this.db.query(`INSERT INTO comments(project,task_id,who,text,t) VALUES (?,?,?,?,?)`)
            .run(this.pid, id, agent, note, now);
        }
      }
      return {
        event: {
          action: t.column !== column ? "moved" : changed || wt?.created ? "updated" : "",
          taskId: id,
          detail: `→ ${d.cols.find((c) => c.id === column)?.name ?? column}`,
        },
        result: {
          task: getTask(this.db, this.pid, id),
          ...(wt ? { worktreeInfo: `${wt.worktree} (branch ${wt.branch} from ${wt.baseBranch})` } : {}),
        },
      };
    });
  }

  deleteTask(who: string, via: string, id: string): void {
    this.write(who, via, () => {
      const t = getTask(this.db, this.pid, id);
      const subRows = this.db
        .query(`SELECT ${TASK_COLS} FROM tasks WHERE project=? AND parent=?`)
        .all(this.pid, id) as TaskRow[];
      const subs = subRows.map(rowToTask);
      for (const affected of [t, ...subs]) {
        this.guardHandoffWrite(who, via, affected.id);
        this.protectHandoff(affected.id);
      }
      if (t.parent) this.protectHandoff(t.parent);
      const cleanupTargets = [t, ...subs].filter((x) => Boolean(x.worktree));
      const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
      for (const target of cleanupTargets) {
        if (target.worktree && existsSync(target.worktree)) {
          this.checkWorktreeCleanup(dir, target);
        }
      }
      for (const target of cleanupTargets) {
        const warning = this.removeTaskWorktree(target);
        if (warning) throw new Error(warning);
      }
      this.db
        .query(
          `DELETE FROM comments WHERE project=? AND task_id IN (SELECT id FROM tasks WHERE project=? AND (id=? OR parent=?))`
        )
        .run(this.pid, this.pid, id, id);
      this.db
        .query(`DELETE FROM tasks WHERE project=? AND (id=? OR parent=?)`)
        .run(this.pid, id, id);

      const detail =
        subs.length > 0 ? `${t.title} and ${subs.length} sub-task(s)` : t.title;
      return {
        event: { action: "deleted", taskId: id, detail },
      };
    });
  }

  saveColumns(who: string, cols: Column[]): void {
    this.write(who, "ui", () => {
      if (cols.length === 0) {
        throw new Error("a board needs at least one column");
      }
      const keep = new Set<string>();
      for (const c of cols) {
        if (!NAME_RE.test(c.id) || keep.has(c.id)) {
          throw new Error(`bad or duplicate column id ${JSON.stringify(c.id)}`);
        }
        if (!c.name.trim()) {
          throw new Error("column name cannot be empty");
        }
        keep.add(c.id);
      }
      checkRoles(cols);
      const old = getColumns(this.db, this.pid);
      if (this.hasOpenHandoffs() && colByRole(old, "in_progress")?.id !== colByRole(cols, "in_progress")?.id) {
        this.protectHandoffProject();
      }
      for (const c of old) {
        const row = this.db
          .query(`SELECT count(*) AS n FROM tasks WHERE project=? AND col=?`)
          .get(this.pid, c.id) as { n: number };
        if (!keep.has(c.id) && row.n > 0) {
          throw new Error(`column ${JSON.stringify(c.name)} still has ${row.n} tasks`);
        }
      }
      this.db.query(`DELETE FROM columns WHERE project=?`).run(this.pid);
      cols.forEach((c, idx) => insertColumn(this.db, this.pid, c, idx));
      return { event: { action: "updated columns" } };
    });
  }

  saveSettings(who: string, st: Settings): void {
    this.write(who, "ui", () => {
      let prefix = (st.prefix ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (!prefix) prefix = "KB";
      const normalized: Omit<Settings, "board" | "me"> & { board?: string; me?: string } = {
        prefix,
        defaultCol: st.defaultCol ?? "todo",
        defaultAssignee: st.defaultAssignee ?? "",
        archiveDays: st.archiveDays ?? 0,
        ...(st.planStorage === "files" ? { planStorage: "files" } : {}),
        ...(st.ticketStorage === "files" ? { ticketStorage: "files" } : {}),
        ...(st.baseBranch?.trim() ? { baseBranch: st.baseBranch.trim() } : {}),
        ...(st.allowMergeToBase ? { allowMergeToBase: true } : {}),
        ...(st.useWorktrees ? { useWorktrees: true } : {}),
        perms: st.perms ?? {},
      };
      const boardName = (st.board ?? "").trim();
      if (boardName) {
        this.db.query(`UPDATE projects SET name=? WHERE id=?`).run(boardName, this.pid);
      }
      putMeta(this.db, `settings:${this.pid}`, normalized);
      return { event: { action: "updated settings" } };
    });
  }

  saveMembers(who: string, ms: Member[]): void {
    this.write(who, "ui", () => {
      const keep = new Set<string>();
      for (const m of ms) {
        if (!NAME_RE.test(m.name) || keep.has(m.name)) {
          throw new Error(
            `bad or duplicate member name ${JSON.stringify(m.name)} (lowercase letters, digits, - _)`
          );
        }
        if (m.icon && !NAME_RE.test(m.icon)) {
          throw new Error(`bad icon ${JSON.stringify(m.icon)}`);
        }
        keep.add(m.name);
      }
      if (!keep.has(this.kdb.me())) {
        throw new Error(`you (${this.kdb.me()}) can't remove yourself`);
      }
      const old = getMembers(this.db);
      const agents = new Set(ms.filter((m) => m.agent).map((m) => m.name));
      for (const m of old) {
        if (m.agent && !agents.has(m.name)) this.handoffs.revokeMember(who, m.name);
        if (!keep.has(m.name)) {
          this.db.query(`UPDATE tasks SET assignee='' WHERE assignee=?`).run(m.name);
        }
      }
      this.db.query(`DELETE FROM members`).run();
      ms.forEach((m, idx) => {
        this.db
          .query(`INSERT INTO members(name,color,agent,pos,icon) VALUES (?,?,?,?,?)`)
          .run(m.name, m.color, m.agent ? 1 : 0, idx, m.icon ?? "");
      });
      return { event: { action: "updated members" } };
    });
  }

  saveLabels(who: string, ls: Label[]): void {
    this.write(who, "ui", () => {
      const keep = new Set<string>();
      const cleaned = ls.map((l) => {
        const name = l.name.trim();
        if (!name || name.length > 40 || keep.has(name)) {
          throw new Error(`bad or duplicate label ${JSON.stringify(name)}`);
        }
        keep.add(name);
        return { ...l, name };
      });
      this.rewriteLabels((cur) => cur.filter((name) => keep.has(name)));
      this.db.query(`DELETE FROM labels WHERE project=?`).run(this.pid);
      cleaned.forEach((l, idx) => {
        this.db.query(`INSERT INTO labels VALUES (?,?,?,?)`).run(this.pid, l.name, l.color, idx);
      });
      return { event: { action: "updated labels" } };
    });
  }

  renameLabel(who: string, input: RenameInput): void {
    this.write(who, "ui", () => {
      const to = input.to.trim();
      if (!to || to.length > 40) {
        throw new Error("bad label name");
      }
      const existing = this.db
        .query(`SELECT count(*) AS n FROM labels WHERE project=? AND name=?`)
        .get(this.pid, to) as { n: number };
      if (existing.n > 0) {
        throw new Error(`label ${JSON.stringify(to)} already exists`);
      }
      this.db
        .query(`UPDATE labels SET name=? WHERE project=? AND name=?`)
        .run(to, this.pid, input.from);
      this.rewriteLabels((cur) => cur.map((l) => (l === input.from ? to : l)));
      return { event: { action: "renamed label", detail: `${input.from} → ${to}` } };
    });
  }

  private rewriteLabels(fn: (labels: string[]) => string[]): void {
    const rows = this.db
      .query(`SELECT id,labels FROM tasks WHERE project=? ORDER BY pos`)
      .all(this.pid) as Array<{ id: string; labels: string }>;
    for (const r of rows) {
      const prev = JSON.parse(r.labels) as string[];
      const next = fn([...prev]);
      if (next.length !== prev.length || next.some((v, i) => v !== prev[i])) {
        this.db
          .query(`UPDATE tasks SET labels=? WHERE project=? AND id=?`)
          .run(JSON.stringify(next), this.pid, r.id);
      }
    }
  }

  deleteAllTasks(who: string): void {
    this.write(who, "ui", () => {
      this.protectHandoffProject();
      this.db.query(`DELETE FROM comments WHERE project=?`).run(this.pid);
      this.db.query(`DELETE FROM tasks WHERE project=?`).run(this.pid);
      return { event: { action: "deleted all tasks" } };
    });
  }

  logBlocked(who: string, perm: string, taskId: string): void {
    this.write(who, "mcp", () => ({
      event: {
        action: "was blocked from",
        detail: PERM_NAMES[perm] ?? perm,
        taskId,
      },
    }));
  }

  refreshPlans(): void {
    this.kdb.refreshPlans(this.pid);
  }

  setPlan(who: string, via: string, input: PlanInput): Task {
    return this.kdb.atomic(() => {
      this.guardHandoffWrite(who, via, input.id);
      return setPlanOnStore(this.kdb, this.pid, who, via, input);
    });
  }

  joinAgent(name: string): void {
    const existing = this.db
      .query(`SELECT count(*) AS n FROM members WHERE name=?`)
      .get(name) as { n: number };
    if (existing.n > 0) return;
    this.write(name, "mcp", () => {
      this.db
        .query(
          `INSERT INTO members(name,color,agent,pos) VALUES (?,?,1,(SELECT coalesce(max(pos),0)+1 FROM members)) ON CONFLICT(name) DO NOTHING`
        )
        .run(name, "#56b6c2");
      return { event: { action: "joined as an agent" } };
    });
  }

  addComment(who: string, via: string, input: CommentInput): Comment {
    return this.write(who, via, () => {
      this.guardHandoffWrite(who, via, input.id, true);
      if (!input.text?.trim()) {
        throw new Error("comment text is required");
      }
      const t = getTask(this.db, this.pid, input.id);
      const c: Comment = {
        id: 0,
        who,
        text: input.text,
        t: Date.now(),
      };
      if (input.reply_to) {
        const parent = t.comments.find((x) => x.id === input.reply_to);
        if (!parent) {
          throw new Error(`comment ${input.reply_to} not found on ${input.id}`);
        }
        c.replyTo = parent.replyTo || input.reply_to;
      } else if (input.anchor) {
        if (!t.plan) {
          throw new Error(`${input.id} has no plan to comment on`);
        }
        const cleaned = cleanAnchor(input.anchor);
        c.quote = cleaned.quote;
        c.prefix = cleaned.prefix;
        c.suffix = cleaned.suffix;
        c.section = cleaned.section;
        c.planVersion = t.planVersion ?? 0;
      }

      const res = this.db
        .query(
          `INSERT INTO comments(project,task_id,who,text,t,quote,prefix,suffix,section,plan_version,reply_to,resolved) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          this.pid,
          input.id,
          c.who,
          c.text,
          c.t,
          c.quote ?? "",
          c.prefix ?? "",
          c.suffix ?? "",
          c.section ?? "",
          c.planVersion ?? 0,
          c.replyTo ?? 0,
          c.resolved ? 1 : 0
        );
      c.id = Number(res.lastInsertRowid);
      this.db
        .query(`UPDATE tasks SET updated=? WHERE project=? AND id=?`)
        .run(Date.now(), this.pid, input.id);

      return {
        event: { action: "commented on", taskId: input.id },
        result: c,
      };
    });
  }

  resolveComment(who: string, via: string, taskId: string, id: number, resolved: boolean): void {
    if (via !== "ui") {
      throw new Error(
        "only people on the board resolve comments; reply instead (add_comment reply_to)"
      );
    }
    this.write(who, via, () => {
      const res = this.db
        .query(`UPDATE comments SET resolved=? WHERE project=? AND task_id=? AND id=? AND reply_to=0`)
        .run(resolved ? 1 : 0, this.pid, taskId, id);
      if (res.changes === 0) {
        throw new Error(`comment ${id} not found on ${taskId} (replies can't be resolved)`);
      }
      this.db
        .query(`UPDATE tasks SET updated=? WHERE project=? AND id=?`)
        .run(Date.now(), this.pid, taskId);
      return {
        event: {
          action: resolved ? "resolved a comment on" : "reopened a comment on",
          taskId,
          detail: `#${id}`,
        },
      };
    });
  }

  deleteComment(who: string, via: string, taskId: string, id: number): void {
    if (via !== "ui") {
      throw new Error("only people on the board delete comments");
    }
    this.write(who, via, () => {
      const res = this.db
        .query(`DELETE FROM comments WHERE project=? AND task_id=? AND (id=? OR reply_to=?)`)
        .run(this.pid, taskId, id, id);
      if (res.changes === 0) {
        throw new Error(`comment ${id} not found on ${taskId}`);
      }
      this.db
        .query(`UPDATE tasks SET updated=? WHERE project=? AND id=?`)
        .run(Date.now(), this.pid, taskId);
      const replies = res.changes - 1;
      let detail = `#${id}`;
      if (replies === 1) detail += " and its reply";
      else if (replies > 1) detail += ` and ${replies} replies`;
      return {
        event: { action: "deleted a comment on", taskId, detail },
      };
    });
  }

  importBoard(who: string, b: Board): void {
    if (!b.columns || b.columns.length === 0) {
      throw new Error("import has no columns");
    }
    checkRoles(b.columns);
    checkImportParents(b.tasks ?? []);

    this.write(who, "ui", () => {
      this.protectHandoffProject();
      for (const tbl of ["comments", "tasks", "columns", "labels"]) {
        this.db.query(`DELETE FROM ${tbl} WHERE project=?`).run(this.pid);
      }
      b.columns.forEach((c, idx) => insertColumn(this.db, this.pid, c, idx));
      for (const m of b.members ?? []) {
        this.db
          .query(
            `INSERT INTO members(name,color,agent,pos,icon) VALUES (?,?,?,(SELECT coalesce(max(pos),0)+1 FROM members),?) ON CONFLICT(name) DO NOTHING`
          )
          .run(m.name, m.color, m.agent ? 1 : 0, m.icon ?? "");
      }
      (b.labels ?? []).forEach((l, idx) => {
        this.db.query(`INSERT INTO labels VALUES (?,?,?,?)`).run(this.pid, l.name, l.color, idx);
      });

      let maxSeq = 0;
      for (const t of b.tasks ?? []) {
        checkLink(t.link ?? "");
        const normalized: Task = {
          ...t,
          labels: t.labels ?? [],
          checklist: t.checklist ?? [],
          comments: t.comments ?? [],
        };
        this.insertTask(normalized);
        const idMap = new Map<number, number>();
        for (const c of normalized.comments) {
          const oldId = c.id;
          const replyTo = c.replyTo ? (idMap.get(c.replyTo) ?? 0) : 0;
          const res = this.db
            .query(
              `INSERT INTO comments(project,task_id,who,text,t,quote,prefix,suffix,section,plan_version,reply_to,resolved) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
            )
            .run(
              this.pid,
              normalized.id,
              c.who,
              c.text,
              c.t,
              c.quote ?? "",
              c.prefix ?? "",
              c.suffix ?? "",
              c.section ?? "",
              c.planVersion ?? 0,
              replyTo,
              c.resolved ? 1 : 0
            );
          idMap.set(oldId, Number(res.lastInsertRowid));
        }
        const dash = normalized.id.lastIndexOf("-");
        if (dash >= 0) {
          const n = Number.parseInt(normalized.id.slice(dash + 1), 10);
          if (Number.isFinite(n)) maxSeq = Math.max(maxSeq, n);
        }
      }
      putMeta(this.db, `seq:${this.pid}`, maxSeq);
      const st = b.settings ?? ({} as Settings);
      putMeta(this.db, `settings:${this.pid}`, {
        prefix: st.prefix || "KB",
        defaultCol: st.defaultCol || "todo",
        defaultAssignee: st.defaultAssignee || "",
        archiveDays: st.archiveDays || 0,
        ...(st.planStorage ? { planStorage: st.planStorage } : {}),
        ...(st.ticketStorage ? { ticketStorage: st.ticketStorage } : {}),
        ...(st.baseBranch?.trim() ? { baseBranch: st.baseBranch.trim() } : {}),
        ...(st.allowMergeToBase ? { allowMergeToBase: true } : {}),
        ...(st.useWorktrees ? { useWorktrees: true } : {}),
        perms: st.perms ?? defaultPerms(),
      });
      return {
        event: { action: "imported", detail: `${(b.tasks ?? []).length} tasks` },
      };
    });
  }

  private git(dir: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
    const res = Bun.spawnSync(["git", ...args], { cwd: dir });
    return {
      ok: res.exitCode === 0,
      stdout: new TextDecoder().decode(res.stdout).trim(),
      stderr: new TextDecoder().decode(res.stderr).trim(),
    };
  }

  private validateBranchName(branch: string): void {
    const res = Bun.spawnSync(["git", "check-ref-format", "--branch", branch]);
    if (res.exitCode !== 0) {
      throw new Error(`invalid git branch name: ${JSON.stringify(branch)}`);
    }
  }

  /**
   * Resolves the parent Git branch for a task:
   * - Top-level task: project `baseBranch` (default "main").
   * - First subtask: parent task's `branch` (fallback to `baseBranch`).
   * - Subsequent subtasks: previous subtask's `branch` (fallback to parent's `branch` / `baseBranch`).
   */
  resolveParentBranch(t: Task): string {
    const st = getSettings(this.db, this.pid);
    const root = (st.baseBranch ?? "").trim() || "main";
    if (!t.parent) return root;
    const parent = getTask(this.db, this.pid, t.parent);
    const subs = this.db
      .query(`SELECT id, branch FROM tasks WHERE project=? AND parent=? ORDER BY pos ASC, created ASC`)
      .all(this.pid, t.parent) as Array<{ id: string; branch: string }>;
    const idx = subs.findIndex((s) => s.id === t.id);
    if (idx > 0) {
      for (let i = idx - 1; i >= 0; i--) {
        if (subs[i].branch?.trim()) return subs[i].branch.trim();
      }
    }
    return parent.branch?.trim() || root;
  }

  /**
   * Creates the Git branch for `t` from its resolved parent branch if it does not exist yet.
   * When branching a subtask from an active parent branch with uncommitted changes, commits
   * the parent's pending changes first so the child branch inherits the latest code.
   */
  ensureTaskBranch(t: Task): { branch: string; baseBranch: string; created: boolean; error?: string } | null {
    const branch = t.branch?.trim();
    if (!branch) return null;
    this.validateBranchName(branch);
    const baseBranch = this.resolveParentBranch(t);
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (!dir) {
      return { branch, baseBranch, created: false };
    }
    try {
      if (!this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
        return { branch, baseBranch, created: false };
      }
      if (this.git(dir, ["rev-parse", "--verify", branch]).ok) {
        return { branch, baseBranch, created: false };
      }
      if (t.parent) {
        const headBranch = this.git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
        const st = this.git(dir, ["status", "--porcelain"]);
        if (headBranch.ok && headBranch.stdout === baseBranch && st.stdout.length > 0) {
          const all = this.tasks();
          const sourceTask = all.find((x) => x.branch?.trim() === baseBranch) ?? getTask(this.db, this.pid, t.parent);
          const msg = (sourceTask.commitMessage ?? "").trim() || `${sourceTask.id}: ${sourceTask.title}`;
          if (this.git(dir, ["add", "-A"]).ok) {
            this.git(dir, ["commit", "-m", msg]);
          }
        }
      }
      if (!this.git(dir, ["rev-parse", "--verify", baseBranch]).ok) {
        return { branch, baseBranch, created: false, error: `base branch ${baseBranch} does not exist` };
      }
      const res = this.git(dir, ["branch", branch, baseBranch]);
      if (res.ok) {
        return { branch, baseBranch, created: true };
      }
      return { branch, baseBranch, created: false, error: res.stderr || "git branch failed" };
    } catch (err) {
      return { branch, baseBranch, created: false, error: (err as Error).message };
    }
  }

  private pathsEqual(a: string, b: string): boolean {
    const ra = path.resolve(a);
    const rb = path.resolve(b);
    return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
  }

  private ensureGitInfoExclude(dir: string, pattern: string): void {
    const common = this.git(dir, ["rev-parse", "--git-common-dir"]);
    if (!common.ok || !common.stdout) return;
    const commonDir = path.isAbsolute(common.stdout) ? common.stdout : path.resolve(dir, common.stdout);
    const excludeFile = path.join(commonDir, "info", "exclude");
    try {
      mkdirSync(path.dirname(excludeFile), { recursive: true });
      const content = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
      const lines = content.split(/\r?\n/).map((l) => l.trim());
      if (!lines.includes(pattern)) {
        const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
        appendFileSync(excludeFile, `${prefix}${pattern}\n`);
      }
    } catch {
      // non-fatal
    }
  }

  private listWorktrees(dir: string): Array<{ path: string; branch?: string; locked?: boolean }> {
    const res = this.git(dir, ["worktree", "list", "--porcelain", "-z"]);
    if (!res.ok || !res.stdout) return [];
    const items: Array<{ path: string; branch?: string; locked?: boolean }> = [];
    let cur: (typeof items)[number] | null = null;
    for (const line of res.stdout.split("\0")) {
      if (!line) {
        if (cur) {
          items.push(cur);
          cur = null;
        }
        continue;
      }
      if (line.startsWith("worktree ")) {
        if (cur) items.push(cur);
        cur = { path: line.slice("worktree ".length).trim() };
      } else if (cur && line.startsWith("branch refs/heads/")) {
        cur.branch = line.slice("branch refs/heads/".length);
      } else if (cur && (line === "locked" || line.startsWith("locked "))) {
        cur.locked = true;
      }
    }
    if (cur) items.push(cur);
    return items;
  }

  worktreeStatuses(): TaskWorktreeStatus[] {
    const tasks = this.tasks().filter((t) => t.worktree);
    if (tasks.length === 0) return [];
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    const registered = dir ? this.listWorktrees(dir) : [];
    return tasks.map((t) => {
      const wt = t.worktree!;
      const row: TaskWorktreeStatus = { taskId: t.id, title: t.title, path: wt, branch: t.branch };
      try {
        this.checkWorktreeCleanup(dir, t, registered);
      } catch (err) {
        row.blocker = (err as Error).message;
      }
      return row;
    });
  }

  private findTaskWorktree(dir: string | undefined, t: Task, registered?: ReturnType<ProjectStore["listWorktrees"]>) {
    const wt = t.worktree ?? "";
    const active = dir && wt && existsSync(wt)
      ? (registered ?? this.listWorktrees(dir)).find((entry) => this.pathsEqual(entry.path, wt))
      : undefined;
    if (!active) {
      throw new Error(`Không tìm thấy worktree Git của ${t.id} (${wt}). Hãy mở lại worktree trước khi tiếp tục.`);
    }
    if (!active.branch || active.branch !== t.branch?.trim()) {
      throw new Error(
        `Worktree của ${t.id} (${wt}) đang ở ${active.branch ?? "detached HEAD"}; cần checkout nhánh ${t.branch ?? "của task"}.`
      );
    }
    return active;
  }

  private verifyTaskWorktree(dir: string | undefined, t: Task): string {
    return this.findTaskWorktree(dir, t).path;
  }

  inspectHandoffWorktree(task: Task): HandoffGit {
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    const worktree = this.verifyTaskWorktree(dir, task);
    const root = this.git(worktree, ["--no-optional-locks", "rev-parse", "--show-toplevel"]);
    const commonDir = (folder: string) => {
      const result = this.git(folder, ["--no-optional-locks", "rev-parse", "--git-common-dir"]);
      if (!result.ok) throw new Error("Không xác minh được repo Git của worktree.");
      return realpathSync(path.resolve(folder, result.stdout));
    };
    if (!dir || !root.ok || !this.pathsEqual(realpathSync(root.stdout), realpathSync(worktree)) ||
        !this.pathsEqual(commonDir(dir), commonDir(worktree))) {
      throw new Error("Đường dẫn không phải worktree đã đăng ký của repo này.");
    }
    const head = this.git(worktree, ["--no-optional-locks", "rev-parse", "--verify", "HEAD"]);
    const branch = this.git(worktree, ["--no-optional-locks", "symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (!branch.ok || branch.stdout !== task.branch) throw new Error("Worktree không checkout đúng nhánh của task.");
    const status = this.git(worktree, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal"]);
    if (!head.ok || !status.ok) throw new HandoffError("RETRYABLE", "Không đọc được HEAD hoặc trạng thái Git của worktree. Hãy thử lại.");
    return {
      mode: "worktree", path: realpathSync(worktree), branch: branch.stdout, head: head.stdout,
      dirty: this.hasWorktreeChanges(worktree, status.stdout, dir),
    };
  }

  private checkWorktreeCleanup(
    dir: string | undefined,
    t: Task,
    registered?: ReturnType<ProjectStore["listWorktrees"]>,
  ): void {
    const active = this.findTaskWorktree(dir, t, registered);
    if (active.locked) throw new Error(`Worktree của ${t.id} đang bị khóa trong Git.`);
    this.checkCleanWorktree(t, active.path, dir, true);
  }

  private checkCleanWorktree(t: Task, wt: string, dir?: string, includeIgnored = false): void {
    const args = ["status", "--porcelain", "--untracked-files=all"];
    if (includeIgnored) args.push("--ignored=matching");
    const status = this.git(wt, args);
    if (!status.ok) {
      throw new Error(status.stderr || `Không thể kiểm tra trạng thái worktree của ${t.id} (${wt}).`);
    }
    if (!this.hasWorktreeChanges(wt, status.stdout, dir)) return;

    throw new Error(
      `Worktree của ${t.id} còn thay đổi chưa commit hoặc file cục bộ (${wt}). Hãy lưu lại trước khi tiếp tục.`
    );
  }

  private sharedModulesLink(dir: string, wt: string): string | undefined {
    const link = path.join(wt, "node_modules");
    const target = path.join(dir, "node_modules");
    if (!lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() || !existsSync(link) || !existsSync(target)) {
      return;
    }
    return this.pathsEqual(realpathSync(link), realpathSync(target)) ? link : undefined;
  }

  private hasWorktreeChanges(wt: string, status: string, dir?: string): boolean {
    if (!status) return false;
    return !dir || !/^(?:\?\?|!!) node_modules\/?$/.test(status) || !this.sharedModulesLink(dir, wt);
  }

  private worktreePathspec(dir: string | undefined, wt: string): string[] {
    return dir && this.sharedModulesLink(dir, wt) ? ["--", ".", ":(exclude,top)node_modules"] : [];
  }

  private stageWorktree(wt: string, pathspec: string[]) {
    // Git treats an explicit pathspec naming an ignored entry as an error.
    const alreadyIgnored = pathspec.length > 0 && this.git(wt, ["check-ignore", "--quiet", "--", "node_modules"]).ok;
    return this.git(wt, ["add", "-A", ...(alreadyIgnored ? [] : pathspec)]);
  }

  /**
   * Ensures an isolated Git worktree exists for `t` under `.duxtea-agent-task-manager/worktrees/<id>`.
   * Handles stale worktree pruning, `.git/info/exclude`, duplicate-branch protection,
   * auto-committing dirty parent/previous subtask worktrees, and linking `node_modules`.
   */
  ensureTaskWorktree(t: Task, allowParentCommit = true): { worktree: string; branch: string; baseBranch: string; created: boolean } {
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (!dir || !this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
      throw new Error("Thư mục dự án không phải là repo Git hợp lệ nên không thể tạo worktree.");
    }

    const branch = t.branch?.trim() || `task/${t.id.toLowerCase()}`;
    this.validateBranchName(branch);

    this.git(dir, ["worktree", "prune"]);
    this.ensureGitInfoExclude(dir, `${PROJECT_DATA_DIR}/worktrees/`);

    const baseBranch = this.resolveParentBranch({ ...t, branch });
    const expectedPath = path.join(dir, PROJECT_DATA_DIR, "worktrees", t.id);
    const previousPath = path.join(dir, LEGACY_DATA_DIR, "worktrees", t.id);
    const worktrees = this.listWorktrees(dir);
    const conflict = worktrees.find((w) => w.branch === branch);
    if (conflict) {
      const worktree = [expectedPath, previousPath].find((p) => this.pathsEqual(conflict.path, p));
      if (worktree && existsSync(worktree)) {
        if (t.worktree !== worktree || t.branch !== branch) {
          this.db
            .query(`UPDATE tasks SET branch=?, worktree=?, updated=? WHERE project=? AND id=?`)
            .run(branch, worktree, Date.now(), this.pid, t.id);
        }
        return { worktree, branch, baseBranch, created: false };
      }
      if (this.pathsEqual(conflict.path, dir)) {
        throw new Error(
          `Nhánh "${branch}" đang được checkout ở thư mục repo chính; hãy chuyển repo chính về nhánh gốc hoặc dùng tên nhánh khác.`
        );
      }
      throw new Error(`Nhánh "${branch}" đang được checkout tại worktree khác (${conflict.path}).`);
    }

    if (t.parent) {
      const sourceWt = worktrees.find((w) => w.branch === baseBranch);
      if (sourceWt && existsSync(sourceWt.path)) {
        const pathspec = this.worktreePathspec(dir, sourceWt.path);
        const dirty = this.git(sourceWt.path, ["status", "--porcelain", ...pathspec]);
        if (!dirty.ok) throw new Error(dirty.stderr || `Không thể kiểm tra nhánh mẹ "${baseBranch}".`);
        if (dirty.stdout.length > 0) {
          if (!allowParentCommit) throw new Error("Hãy commit thay đổi trong worktree nguồn trước khi chạy agent cho task con.");
          const all = this.tasks();
          const sourceTask =
            all.find((x) => x.branch?.trim() === baseBranch) ?? getTask(this.db, this.pid, t.parent);
          const msg = (sourceTask.commitMessage ?? "").trim() || `${sourceTask.id}: ${sourceTask.title}`;
          const add = this.stageWorktree(sourceWt.path, pathspec);
          if (!add.ok) throw new Error(add.stderr || `Không thể stage thay đổi ở nhánh mẹ "${baseBranch}".`);
          const cm = this.git(sourceWt.path, ["commit", "-m", msg]);
          if (!cm.ok) {
            throw new Error(cm.stderr || `Không thể tự commit nhánh mẹ "${baseBranch}" trước khi tách worktree.`);
          }
        }
      }
    }

    mkdirSync(path.dirname(expectedPath), { recursive: true });
    const branchExists = this.git(dir, ["rev-parse", "--verify", branch]).ok;
    if (branchExists) {
      const addRes = this.git(dir, ["worktree", "add", expectedPath, branch]);
      if (!addRes.ok) {
        throw new Error(addRes.stderr || `Không thể tạo worktree cho nhánh "${branch}".`);
      }
    } else {
      if (!this.git(dir, ["rev-parse", "--verify", baseBranch]).ok) {
        throw new Error(`Nhánh gốc "${baseBranch}" không tồn tại trong repo Git.`);
      }
      const addRes = this.git(dir, ["worktree", "add", "-b", branch, expectedPath, baseBranch]);
      if (!addRes.ok) {
        throw new Error(addRes.stderr || `Không thể tạo worktree "${branch}" từ "${baseBranch}".`);
      }
    }

    const srcModules = path.join(dir, "node_modules");
    const dstModules = path.join(expectedPath, "node_modules");
    if (existsSync(srcModules) && !existsSync(dstModules)) {
      try {
        // A directory-only ignore pattern does not match a POSIX symlink.
        if (this.git(dir, ["check-ignore", "--quiet", "--", "node_modules/"]).ok) {
          this.ensureGitInfoExclude(dir, "/node_modules");
        }
        symlinkSync(srcModules, dstModules, process.platform === "win32" ? "junction" : "dir");
      } catch {
        // best-effort; ignore if symlink/junction is blocked
      }
    }

    this.db
      .query(`UPDATE tasks SET branch=?, worktree=?, updated=? WHERE project=? AND id=?`)
      .run(branch, expectedPath, Date.now(), this.pid, t.id);
    return { worktree: expectedPath, branch, baseBranch, created: true };
  }

  private removeTaskWorktree(t: Task): string | undefined {
    const wt = (t.worktree ?? "").trim();
    if (!wt) return;
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (!dir || !this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
      return existsSync(wt) ? `Không thể mở repo để dọn worktree của ${t.id} (${wt}).` : undefined;
    }

    if (existsSync(wt)) {
      try {
        this.checkWorktreeCleanup(dir, t);
        // Git for Windows can leave the junction and its enclosing directory behind.
        const link = this.sharedModulesLink(dir, wt);
        if (link) unlinkSync(link);
      } catch (err) {
        return (err as Error).message;
      }
      const rm = this.git(dir, ["worktree", "remove", wt]);
      if (!rm.ok || existsSync(wt)) {
        return `Không thể tự xóa thư mục worktree (${wt}): ${rm.stderr || "đang có tiến trình mở"}`;
      }
    }
    this.git(dir, ["worktree", "prune"]);
  }

  /**
   * Approves a task: if the task has an active worktree, commits inside that worktree without
   * altering the main repository's HEAD; otherwise checks out `task.branch` in the main repo
   * and commits pending changes using `task.commitMessage` (fallback `<id>: <title>`).
   */
  approveTask(
    who: string,
    id: string
  ): { task: Task; committed: boolean; commitHash?: string; commitMessage?: string } {
    this.protectHandoff(id);
    const t = getTask(this.db, this.pid, id);
    const cols = getColumns(this.db, this.pid);
    const destination = approvedTaskColumn(cols, getSettings(this.db, this.pid), t);
    if (!destination) {
      throw new Error("no done column configured");
    }

    let committed = false;
    let commitHash: string | undefined;
    let commitMessage: string | undefined;

    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    const gitCwd = t.worktree ? this.verifyTaskWorktree(dir, t) : dir;

    if (gitCwd && (t.worktree || this.git(gitCwd, ["rev-parse", "--is-inside-work-tree"]).ok)) {
      if (!t.worktree) {
        const targetBranch = (t.branch ?? "").trim();
        if (targetBranch) {
          this.ensureTaskBranch(t);
          const headBranch = this.git(gitCwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
          if (headBranch.ok && headBranch.stdout !== targetBranch) {
            const co = this.git(gitCwd, ["checkout", targetBranch]);
            if (!co.ok) {
              throw new Error(co.stderr || `git checkout ${targetBranch} failed`);
            }
          }
        }
      }

      const pathspec = t.worktree ? this.worktreePathspec(dir, gitCwd) : [];
      const st = this.git(gitCwd, ["status", "--porcelain", ...pathspec]);
      if (!st.ok) throw new Error(st.stderr || "git status failed");
      if (st.stdout.length > 0) {
        const add = this.stageWorktree(gitCwd, pathspec);
        if (!add.ok) {
          throw new Error(add.stderr || "git add failed");
        }
        commitMessage = (t.commitMessage ?? "").trim() || `${t.id}: ${t.title}`;
        const commit = this.git(gitCwd, ["commit", "-m", commitMessage]);
        if (!commit.ok) {
          throw new Error(commit.stderr || commit.stdout || "git commit failed");
        }
        committed = true;
        const head = this.git(gitCwd, ["rev-parse", "--short", "HEAD"]);
        if (head.ok && head.stdout) {
          commitHash = head.stdout;
        }
      }
    }

    const updated = this.moveTask(who, "ui", { id: t.id, column: destination.id });
    return {
      task: updated,
      committed,
      ...(commitHash ? { commitHash } : {}),
      ...(commitMessage ? { commitMessage } : {}),
    };
  }

  /** Merges `task.branch` into the project's `baseBranch` when `allowMergeToBase` is enabled. */
  mergeTask(
    who: string,
    id: string
  ): {
    branch: string;
    baseBranch: string;
    merged: boolean;
    alreadyUpToDate?: boolean;
    cleanupWarning?: string;
  } {
    this.protectHandoff(id);
    const st = getSettings(this.db, this.pid);
    if (!st.allowMergeToBase) {
      throw new Error('Chức năng "Được merge vào nhánh gốc" đang tắt trong Cài đặt.');
    }
    const t = getTask(this.db, this.pid, id);
    if (t.merged) {
      throw new Error(`Task ${t.id} đã được merge trước đó rồi.`);
    }
    const branch = (t.branch ?? "").trim();
    if (!branch) {
      throw new Error(`Task ${t.id} chưa được gán nhánh Git nên không thể merge.`);
    }
    const baseBranch = (st.baseBranch ?? "").trim() || "main";
    const cols = getColumns(this.db, this.pid);
    const done = doneColumn(cols);
    if (!done) throw new Error("Bảng chưa có cột Hoàn thành.");
    if (!canMergeTask(cols, st, t) && !(t.column === done.id && needsTaskMerge(t, st))) {
      throw new Error("Hãy chuyển task sang Chờ merge trước khi merge nhánh.");
    }
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (!dir || !this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
      throw new Error("Thư mục dự án không phải là repo Git hợp lệ.");
    }

    if (t.worktree) {
      this.checkCleanWorktree(t, this.verifyTaskWorktree(dir, t), dir);
    }

    const status = this.git(dir, ["status", "--porcelain"]);
    if (!status.ok) throw new Error(status.stderr || "Không kiểm tra được trạng thái repo Git.");
    if (status.stdout.length > 0) {
      throw new Error(
        "Working tree đang có thay đổi chưa commit; vui lòng commit hoặc stash trước khi merge."
      );
    }
    if (!this.git(dir, ["rev-parse", "--verify", baseBranch]).ok) {
      throw new Error(`Nhánh gốc "${baseBranch}" không tồn tại trong repo Git.`);
    }
    if (!this.git(dir, ["rev-parse", "--verify", branch]).ok) {
      throw new Error(`Nhánh "${branch}" của task không tồn tại trong repo Git.`);
    }

    const checkout = this.git(dir, ["checkout", baseBranch]);
    if (!checkout.ok) {
      throw new Error(checkout.stderr || `Không thể chuyển sang nhánh gốc "${baseBranch}".`);
    }
    const merge = this.git(dir, ["merge", branch]);
    if (!merge.ok) {
      this.git(dir, ["merge", "--abort"]);
      throw new Error(
        `Xung đột (conflict) khi merge "${branch}" vào "${baseBranch}". Hệ thống đã tự động hủy merge để giữ repo sạch.`
      );
    }

    const alreadyUpToDate = /already up[- ]to[- ]date/i.test(merge.stdout);
    const cleanupWarning = this.removeTaskWorktree(t);
    this.write(who, "ui", () => {
      const pos = t.column === done.id ? t.pos : this.newPos(done.id, "", t.id);
      this.db
        .query(`UPDATE tasks SET merged=1, worktree=?, col=?, pos=?, updated=? WHERE project=? AND id=?`)
        .run(cleanupWarning ? t.worktree ?? "" : "", done.id, pos, Date.now(), this.pid, t.id);
      return {
        event: { action: "merged", taskId: t.id, detail: `${branch} → ${baseBranch}` },
      };
    });
    return {
      branch,
      baseBranch,
      merged: true,
      ...(alreadyUpToDate ? { alreadyUpToDate: true } : {}),
      ...(cleanupWarning ? { cleanupWarning } : {}),
    };
  }
}
