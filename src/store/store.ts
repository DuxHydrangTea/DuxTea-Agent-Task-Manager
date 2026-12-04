import type { Database } from "bun:sqlite";
import {
  DATE_RE,
  NAME_RE,
  PERM_NAMES,
  PRIORITIES,
  ROLE_CLOSED,
  ROLE_DONE,
  defaultPerms,
  doneColumn,
  finishedSet,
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
} from "../shared/types";
import type { KanbanDB } from "./db";
import { setPlanOnStore } from "./plans";

const TASK_COLS =
  `id,title,descr,col,priority,assignee,due,labels,checklist,pos,created,updated,link,human,parent,plan,plan_status,plan_version,plan_path,plan_approved,plan_updated,branch,commit_message`;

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
    if (c.role !== ROLE_DONE && c.role !== ROLE_CLOSED) {
      throw new Error(
        `column ${JSON.stringify(c.name)}: unknown role ${JSON.stringify(c.role)}; valid: done, closed, or empty`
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
  readonly kdb: KanbanDB;
  readonly pid: string;

  constructor(kdb: KanbanDB, pid: string) {
    this.kdb = kdb;
    this.pid = pid;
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
    const tasks = getTasks(this.db, this.pid, true);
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
    return getTasks(this.db, this.pid, false);
  }

  task(id: string): Task {
    return getTask(this.db, this.pid, id);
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
        `INSERT INTO tasks(project,${TASK_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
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
        t.commitMessage ?? ""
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
        if (!d.cols.some((c) => c.id === column)) {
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
      const due = input.due ?? "";
      const link = input.link ?? "";

      this.checkCol(d, column);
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
      t.pos = this.newPos(input.column, input.before ?? "", t.id);
      t.column = input.column;
      t.updated = Date.now();
      this.db
        .query(`UPDATE tasks SET col=?,pos=?,updated=? WHERE project=? AND id=?`)
        .run(t.column, t.pos, t.updated, this.pid, t.id);

      if (from === input.column) {
        return {
          event: { action: "reordered", taskId: t.id },
          result: t,
        };
      }
      const colName = d.cols.find((c) => c.id === input.column)?.name ?? input.column;
      return {
        event: { action: "moved", taskId: t.id, detail: `→ ${colName}` },
        result: t,
      };
    });
  }

  deleteTask(who: string, via: string, id: string): void {
    this.write(who, via, () => {
      const t = getTask(this.db, this.pid, id);
      const subCountRow = this.db
        .query(`SELECT count(*) AS n FROM tasks WHERE project=? AND parent=?`)
        .get(this.pid, id) as { n: number };
      this.db
        .query(
          `DELETE FROM comments WHERE project=? AND task_id IN (SELECT id FROM tasks WHERE project=? AND (id=? OR parent=?))`
        )
        .run(this.pid, this.pid, id, id);
      this.db
        .query(`DELETE FROM tasks WHERE project=? AND (id=? OR parent=?)`)
        .run(this.pid, id, id);

      const detail =
        subCountRow.n > 0 ? `${t.title} and ${subCountRow.n} sub-task(s)` : t.title;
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
      for (const m of old) {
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
    return setPlanOnStore(this.kdb, this.pid, who, via, input);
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

  /**
   * Approves a task: checks out `task.branch` (creating it if needed), stages and commits
   * any pending changes using `task.commitMessage` (fallback `<id>: <title>`), then moves
   * the task to the done column.
   */
  approveTask(
    who: string,
    id: string
  ): { task: Task; committed: boolean; commitHash?: string; commitMessage?: string } {
    const t = getTask(this.db, this.pid, id);
    const cols = getColumns(this.db, this.pid);
    const doneCol = doneColumn(cols);
    if (!doneCol) {
      throw new Error("no done column configured");
    }

    let committed = false;
    let commitHash: string | undefined;
    let commitMessage: string | undefined;

    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (dir && this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
      const targetBranch = (t.branch ?? "").trim();
      if (targetBranch) {
        this.ensureTaskBranch(t);
        const headBranch = this.git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
        if (headBranch.ok && headBranch.stdout !== targetBranch) {
          const co = this.git(dir, ["checkout", targetBranch]);
          if (!co.ok) {
            throw new Error(co.stderr || `git checkout ${targetBranch} failed`);
          }
        }
      }

      const st = this.git(dir, ["status", "--porcelain"]);
      if (st.stdout.length > 0) {
        const add = this.git(dir, ["add", "-A"]);
        if (!add.ok) {
          throw new Error(add.stderr || "git add failed");
        }
        commitMessage = (t.commitMessage ?? "").trim() || `${t.id}: ${t.title}`;
        const commit = this.git(dir, ["commit", "-m", commitMessage]);
        if (!commit.ok) {
          throw new Error(commit.stderr || commit.stdout || "git commit failed");
        }
        committed = true;
        const head = this.git(dir, ["rev-parse", "--short", "HEAD"]);
        if (head.ok && head.stdout) {
          commitHash = head.stdout;
        }
      }
    }

    const updated = this.moveTask(who, "ui", { id: t.id, column: doneCol.id });
    return {
      task: updated,
      committed,
      ...(commitHash ? { commitHash } : {}),
      ...(commitMessage ? { commitMessage } : {}),
    };
  }

  /** Merges `task.branch` into the project's `baseBranch` when `allowMergeToBase` is enabled. */
  mergeTask(who: string, id: string): { branch: string; baseBranch: string; merged: boolean } {
    const st = getSettings(this.db, this.pid);
    if (!st.allowMergeToBase) {
      throw new Error('setting "Được merge vào nhánh gốc" is disabled');
    }
    const t = getTask(this.db, this.pid, id);
    const branch = (t.branch ?? "").trim();
    if (!branch) {
      throw new Error(`${t.id} has no branch configured`);
    }
    const baseBranch = (st.baseBranch ?? "").trim() || "main";
    const dir = this.kdb.projects().find((p) => p.id === this.pid)?.dir;
    if (!dir || !this.git(dir, ["rev-parse", "--is-inside-work-tree"]).ok) {
      throw new Error("project directory is not a git repository");
    }

    const status = this.git(dir, ["status", "--porcelain"]);
    if (status.stdout.length > 0) {
      throw new Error("working tree has uncommitted changes; commit or stash before merging");
    }
    if (!this.git(dir, ["rev-parse", "--verify", baseBranch]).ok) {
      throw new Error(`base branch ${baseBranch} does not exist`);
    }
    if (!this.git(dir, ["rev-parse", "--verify", branch]).ok) {
      throw new Error(`task branch ${branch} does not exist`);
    }

    const checkout = this.git(dir, ["checkout", baseBranch]);
    if (!checkout.ok) {
      throw new Error(checkout.stderr || `git checkout ${baseBranch} failed`);
    }
    const merge = this.git(dir, ["merge", branch]);
    if (!merge.ok) {
      this.git(dir, ["merge", "--abort"]);
      throw new Error(merge.stderr || merge.stdout || `git merge ${branch} failed`);
    }

    this.write(who, "ui", () => ({
      event: { action: "merged", taskId: t.id, detail: `${branch} → ${baseBranch}` },
    }));
    return { branch, baseBranch, merged: true };
  }
}
