import { Database } from "bun:sqlite";
import { LEGACY_PROJECT_ID, PRODUCT_NAME, PRODUCT_SLUG } from "../shared/brand";
import {
  ROLE_DONE,
  ROLE_CLOSED,
  ROLE_PENDING_MERGE,
  PENDING_MERGE_LABEL,
  closedColumn,
  defaultColumns,
  defaultLabels,
  defaultPerms,
  doneColumn,
  pendingMergeColumn,
} from "../shared/constants";
import { parseSearchQuery, rankSearch, type SearchProjectData } from "../shared/search";
import type { Column, Event, Project, SearchHit, Settings, Task } from "../shared/types";
import { linkPlanFilesForProject, refreshPlansForProject } from "./plans";
import { ProjectStore, checkRoles, getColumns, getMembers, insertColumn, putMeta } from "./store";
import { exportTicketsSafe } from "./ticketexport";
import { HandoffError } from "./handoffs";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS columns (project TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL,
    wip INTEGER NOT NULL DEFAULT 0, pos INTEGER NOT NULL, role TEXT NOT NULL DEFAULT '', PRIMARY KEY (project, id))`,
  `CREATE TABLE IF NOT EXISTS members (name TEXT PRIMARY KEY, color TEXT NOT NULL, agent INTEGER NOT NULL DEFAULT 0,
    pos INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS labels (project TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project, name))`,
  `CREATE TABLE IF NOT EXISTS tasks (project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '',
    col TEXT NOT NULL, priority TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
    labels TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]', pos REAL NOT NULL, created INTEGER NOT NULL,
    updated INTEGER NOT NULL, link TEXT NOT NULL DEFAULT '', human INTEGER NOT NULL DEFAULT 0, parent TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT '', plan_status TEXT NOT NULL DEFAULT '', plan_version INTEGER NOT NULL DEFAULT 0, plan_path TEXT NOT NULL DEFAULT '', plan_approved INTEGER NOT NULL DEFAULT 0, plan_updated INTEGER NOT NULL DEFAULT 0,
    branch TEXT NOT NULL DEFAULT '', commit_message TEXT NOT NULL DEFAULT '', worktree TEXT NOT NULL DEFAULT '', merged INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project, id))`,
  `CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY, project TEXT NOT NULL, task_id TEXT NOT NULL, who TEXT NOT NULL,
    text TEXT NOT NULL, t INTEGER NOT NULL, quote TEXT NOT NULL DEFAULT '', prefix TEXT NOT NULL DEFAULT '', suffix TEXT NOT NULL DEFAULT '',
    section TEXT NOT NULL DEFAULT '', plan_version INTEGER NOT NULL DEFAULT 0, reply_to INTEGER NOT NULL DEFAULT 0, resolved INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS comments_task ON comments(project, task_id)`,
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, project TEXT NOT NULL, t INTEGER NOT NULL, who TEXT NOT NULL,
    via TEXT NOT NULL, action TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS events_project ON events(project, id)`,
  `CREATE TABLE IF NOT EXISTS task_handoffs (
    project TEXT NOT NULL, task_id TEXT NOT NULL, revision INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','ready','active','inactive')),
    from_agent TEXT NOT NULL, target_agent TEXT NOT NULL, snapshot TEXT NOT NULL,
    lease_hash TEXT NOT NULL DEFAULT '', PRIMARY KEY(project,task_id))`,
  `CREATE TABLE IF NOT EXISTS task_handoff_history (
    project TEXT NOT NULL, task_id TEXT NOT NULL, revision INTEGER NOT NULL,
    entry TEXT NOT NULL, PRIMARY KEY(project,task_id,revision))`,
  `CREATE TABLE IF NOT EXISTS task_handoff_requests (
    project TEXT NOT NULL, task_id TEXT NOT NULL, operation TEXT NOT NULL, request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL, revision INTEGER NOT NULL, response TEXT NOT NULL,
    PRIMARY KEY(project,task_id,operation,request_id))`,
  `CREATE TRIGGER IF NOT EXISTS remove_task_handoffs AFTER DELETE ON tasks BEGIN
    DELETE FROM task_handoffs WHERE project=OLD.project AND task_id=OLD.id;
    DELETE FROM task_handoff_history WHERE project=OLD.project AND task_id=OLD.id;
    DELETE FROM task_handoff_requests WHERE project=OLD.project AND task_id=OLD.id;
  END`,
  `CREATE TABLE IF NOT EXISTS project_chat_turns (
    id INTEGER PRIMARY KEY, project TEXT NOT NULL, request_id TEXT NOT NULL,
    message TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
    created_tasks TEXT NOT NULL DEFAULT '[]', proposals TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL, deadline INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending','complete','failed')), attempt TEXT NOT NULL,
    UNIQUE(project,request_id))`,
  `CREATE INDEX IF NOT EXISTS project_chat_history ON project_chat_turns(project,id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS project_chat_pending ON project_chat_turns(project) WHERE state='pending'`,
];

export type NotifyFn = (project: string, event: Event) => void;
export type ReconcileHook = (pid: string) => void;
export type RefreshPlansHook = (pid: string) => void;

export class TaskManagerDB {
  readonly db: Database;
  readonly path: string;
  private readonly userMe: string;
  private readonly seen = new Map<string, number>();
  private effects?: Array<{ pid: string; event: Event }>;

  notify?: NotifyFn;
  onReconcile?: ReconcileHook;
  onRefreshPlans?: RefreshPlansHook;

  private constructor(db: Database, path: string, me: string) {
    this.db = db;
    this.path = path;
    this.userMe = me;
  }

  static open(path: string, me: string): TaskManagerDB {
    const db = new Database(path, { create: true });
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");

    const instance = new TaskManagerDB(db, path, me);
    try {
      for (const stmt of SCHEMA_STATEMENTS) {
        db.exec(stmt);
      }
      instance.migrate();
      instance.ensureMembers(me);
      return instance;
    } catch (err) {
      db.close();
      throw err;
    }
  }

  me(): string {
    return this.userMe;
  }

  close(): void {
    this.db.close();
  }

  touch(agent: string): void {
    this.seen.set(agent, Date.now());
  }

  seenCopy(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.seen.entries()) {
      out[k] = v;
    }
    return out;
  }

  publish(project: string, event: Event): void {
    this.notify?.(project, event);
  }

  private migrate(): void {
    const addTaskCol = (col: string, ddl: string) => `ALTER TABLE tasks ADD COLUMN ${col} ${ddl}`;
    const addCommentCol = (col: string, ddl: string) => `ALTER TABLE comments ADD COLUMN ${col} ${ddl}`;
    const steps: Array<{ probe: string; alters: string[] }> = [
      {
        probe: `SELECT proposals FROM project_chat_turns LIMIT 0`,
        alters: [`ALTER TABLE project_chat_turns ADD COLUMN proposals TEXT NOT NULL DEFAULT '[]'`],
      },
      {
        probe: `SELECT role FROM columns LIMIT 0`,
        alters: [`ALTER TABLE columns ADD COLUMN role TEXT NOT NULL DEFAULT ''`],
      },
      {
        probe: `SELECT parent FROM tasks LIMIT 0`,
        alters: [addTaskCol("parent", `TEXT NOT NULL DEFAULT ''`)],
      },
      {
        probe: `SELECT branch FROM tasks LIMIT 0`,
        alters: [
          addTaskCol("branch", `TEXT NOT NULL DEFAULT ''`),
          addTaskCol("commit_message", `TEXT NOT NULL DEFAULT ''`),
        ],
      },
      {
        probe: `SELECT merged FROM tasks LIMIT 0`,
        alters: [addTaskCol("merged", `INTEGER NOT NULL DEFAULT 0`)],
      },
      {
        probe: `SELECT worktree FROM tasks LIMIT 0`,
        alters: [addTaskCol("worktree", `TEXT NOT NULL DEFAULT ''`)],
      },
      {
        probe: `SELECT plan FROM tasks LIMIT 0`,
        alters: [
          addTaskCol("plan", `TEXT NOT NULL DEFAULT ''`),
          addTaskCol("plan_status", `TEXT NOT NULL DEFAULT ''`),
          addTaskCol("plan_version", `INTEGER NOT NULL DEFAULT 0`),
        ],
      },
      {
        probe: `SELECT plan_path FROM tasks LIMIT 0`,
        alters: [addTaskCol("plan_path", `TEXT NOT NULL DEFAULT ''`)],
      },
      {
        probe: `SELECT plan_approved FROM tasks LIMIT 0`,
        alters: [addTaskCol("plan_approved", `INTEGER NOT NULL DEFAULT 0`)],
      },
      {
        probe: `SELECT plan_updated FROM tasks LIMIT 0`,
        alters: [
          addTaskCol("plan_updated", `INTEGER NOT NULL DEFAULT 0`),
          `UPDATE tasks SET plan_updated=updated WHERE plan<>''`,
        ],
      },
      {
        probe: `SELECT quote FROM comments LIMIT 0`,
        alters: [
          addCommentCol("quote", `TEXT NOT NULL DEFAULT ''`),
          addCommentCol("prefix", `TEXT NOT NULL DEFAULT ''`),
          addCommentCol("suffix", `TEXT NOT NULL DEFAULT ''`),
          addCommentCol("section", `TEXT NOT NULL DEFAULT ''`),
          addCommentCol("plan_version", `INTEGER NOT NULL DEFAULT 0`),
          addCommentCol("reply_to", `INTEGER NOT NULL DEFAULT 0`),
          addCommentCol("resolved", `INTEGER NOT NULL DEFAULT 0`),
        ],
      },
    ];

    for (const step of steps) {
      try {
        this.db.query(step.probe).all();
        continue;
      } catch {
        for (const alter of step.alters) {
          this.db.exec(alter);
        }
      }
    }

    this.addColumnRoles();
    this.addPendingMergeColumns();
    this.renamePendingMergeColumns();
  }

  /**
   * Refresh the display name of pending-merge columns ("Chờ merge" → "Chờ Gộp")
   * without touching the status key / role stored in the database.
   */
  private renamePendingMergeColumns(): void {
    const key = "migrated:pending-merge-column-name";
    this.db.transaction(() => {
      if (this.db.query("SELECT 1 FROM meta WHERE key=?").get(key)) return;
      const rows = this.db
        .query("SELECT project,id,name FROM columns WHERE role=?")
        .all(ROLE_PENDING_MERGE) as Array<{ project: string; id: string; name: string }>;
      for (const row of rows) {
        const name = row.name.trim().toLowerCase();
        if (name !== "chờ merge" && name !== "chờ gộp") continue;
        if (row.name === PENDING_MERGE_LABEL) continue;
        this.db
          .query("UPDATE columns SET name=? WHERE project=? AND id=?")
          .run(PENDING_MERGE_LABEL, row.project, row.id);
      }
      putMeta(this.db, key, 1);
    }).immediate();
  }

  private addPendingMergeColumns(): void {
    const key = "migrated:pending-merge-column";
    this.db.transaction(() => {
      if (this.db.query("SELECT 1 FROM meta WHERE key=?").get(key)) return;
      for (const { id: pid } of this.projects()) {
        const cols = getColumns(this.db, pid);
        const done = doneColumn(cols);
        if (!done || cols.some((c) => c.role === ROLE_PENDING_MERGE)) continue;
        const existing = cols.find((c) => !c.role && c.id !== done.id && c.name.trim().toLowerCase() === "chờ merge");
        if (existing) {
          this.db.query("UPDATE columns SET role=? WHERE project=? AND id=?").run(ROLE_PENDING_MERGE, pid, existing.id);
          continue;
        }
        let id = ROLE_PENDING_MERGE;
        for (let suffix = 2; cols.some((c) => c.id === id); suffix++) id = `${ROLE_PENDING_MERGE}-${suffix}`;
        const row = this.db.query<{ pos: number }, [string, string]>("SELECT pos FROM columns WHERE project=? AND id=?")
          .get(pid, done.id)!;
        this.db.query("UPDATE columns SET pos=pos+1 WHERE project=? AND pos>=?").run(pid, row.pos);
        insertColumn(this.db, pid, pendingMergeColumn(id), row.pos);
      }
      putMeta(this.db, key, 1);
    }).immediate();
  }

  private addColumnRoles(): void {
    const key = "migrated:column-roles";
    const row = this.db.query(`SELECT count(*) AS n FROM meta WHERE key=?`).get(key) as { n: number };
    if (row.n > 0) return;

    const tx = this.db.transaction(() => {
      const pids = (this.db.query(`SELECT id FROM projects`).all() as Array<{ id: string }>).map(
        (r) => r.id
      );
      for (const pid of pids) {
        const cols = getColumns(this.db, pid);
        if (cols.length === 0 || cols.some((c) => c.role !== "")) {
          continue;
        }
        this.db
          .query(`UPDATE columns SET role=? WHERE project=? AND id=?`)
          .run(ROLE_DONE, pid, cols[cols.length - 1].id);
        let closedId = ROLE_CLOSED;
        for (let i = 2; cols.some((c) => c.id === closedId); i++) {
          closedId = `${ROLE_CLOSED}-${i}`;
        }
        this.db.query(`UPDATE columns SET pos=pos+1 WHERE project=?`).run(pid);
        insertColumn(this.db, pid, closedColumn(closedId), 0);
      }
      putMeta(this.db, key, 1);
    });
    tx();
  }

  private ensureMembers(me: string): void {
    const countRow = this.db.query(`SELECT count(*) AS n FROM members`).get() as { n: number };
    if (countRow.n === 0) {
      const defaults = [
        { name: "claude", color: "#d97757", agent: 1 },
        { name: "codex", color: "#10a37f", agent: 1 },
      ];
      defaults.forEach((m, i) => {
        this.db
          .query(`INSERT INTO members(name,color,agent,pos) VALUES (?,?,?,?)`)
          .run(m.name, m.color, m.agent, i + 1);
      });
    }
    const meRow = this.db
      .query(`SELECT count(*) AS n FROM members WHERE name=?`)
      .get(me) as { n: number };
    if (meRow.n === 0) {
      this.db
        .query(`INSERT INTO members(name,color,agent,pos) VALUES (?,?,0,0)`)
        .run(me, "#c678dd");
    }
  }

  projects(): Project[] {
    const rows = this.db
      .query(`SELECT id,name,dir,created FROM projects ORDER BY lower(name)`)
      .all() as Array<{ id: string; name: string; dir: string; created: number }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.dir ? { dir: r.dir } : {}),
      created: r.created,
    }));
  }

  project(id: string): ProjectStore {
    id = this.resolveProjectId(id);
    const row = this.db
      .query(`SELECT count(*) AS n FROM projects WHERE id=?`)
      .get(id) as { n: number };
    if (row.n === 0) {
      const valid = this.projects()
        .map((p) => p.id)
        .join(", ");
      throw new Error(`unknown project ${JSON.stringify(id)}; valid: ${valid}`);
    }
    return new ProjectStore(this, id);
  }

  projectByDir(dir: string): Project | undefined {
    const row = this.db
      .query(`SELECT id,name,dir,created FROM projects WHERE dir=?`)
      .get(dir) as { id: string; name: string; dir: string; created: number } | null;
    if (!row) return undefined;
    return {
      id: row.id,
      name: row.name,
      ...(row.dir ? { dir: row.dir } : {}),
      created: row.created,
    };
  }

  migrateProductProject(dir: string): void {
    this.db.transaction(() => {
      if (this.projectByDir(dir)?.id !== LEGACY_PROJECT_ID) return;
      if (this.db.query("SELECT 1 FROM projects WHERE id=?").get(PRODUCT_SLUG)) return;

      for (const table of ["columns", "labels", "tasks", "comments", "events", "task_handoffs",
        "task_handoff_history", "task_handoff_requests", "project_chat_turns"]) {
        this.db.query(`UPDATE ${table} SET project=? WHERE project=?`).run(PRODUCT_SLUG, LEGACY_PROJECT_ID);
      }
      for (const table of ["code_mode_projects", "code_mode_credentials", "code_mode_runs",
        "code_mode_proposals", "code_mode_lifecycle"]) {
        if (this.db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) {
          this.db.query(`UPDATE ${table} SET pid=? WHERE pid=?`).run(PRODUCT_SLUG, LEGACY_PROJECT_ID);
        }
      }
      for (const prefix of ["settings", "seq"]) {
        this.db.query("UPDATE meta SET key=? WHERE key=?")
          .run(`${prefix}:${PRODUCT_SLUG}`, `${prefix}:${LEGACY_PROJECT_ID}`);
      }
      this.db.query("UPDATE projects SET id=?,name=? WHERE id=?")
        .run(PRODUCT_SLUG, PRODUCT_NAME, LEGACY_PROJECT_ID);
      putMeta(this.db, "migrated:product-project", true);
    }).immediate();
  }

  resolveProjectId(id: string): string {
    if (id === LEGACY_PROJECT_ID && this.db.query(`SELECT 1 FROM projects
      WHERE id=? AND EXISTS (SELECT 1 FROM meta WHERE key='migrated:product-project')
      AND NOT EXISTS (SELECT 1 FROM projects WHERE id=?)`).get(PRODUCT_SLUG, id)) {
      return PRODUCT_SLUG;
    }
    return id;
  }

  addProject(name: string, dir = ""): Project {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error("project name is required");
    }
    if (dir) {
      const existing = this.projectByDir(dir);
      if (existing) return existing;
    }
    let base = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!base) base = "project";
    base = base.slice(0, 32);

    const project: Project = {
      id: base,
      name: trimmed,
      ...(dir ? { dir } : {}),
      created: Date.now(),
    };

    this.write(() => {
      let candidate = base;
      for (let n = 2; ; n++) {
        const c = this.db
          .query(`SELECT count(*) AS n FROM projects WHERE id=?`)
          .get(candidate) as { n: number };
        if (c.n === 0) break;
        candidate = `${base}-${n}`;
      }
      project.id = candidate;
      this.db
        .query(`INSERT INTO projects VALUES (?,?,?,?)`)
        .run(project.id, project.name, dir, project.created);
      this.seedProject(project.id);
      return {
        pid: project.id,
        event: {
          id: 0,
          t: 0,
          who: this.userMe,
          via: "ui",
          action: "created project",
          detail: project.name,
        },
      };
    });

    this.publish("", {
      id: 0,
      t: Date.now(),
      who: this.userMe,
      via: "ui",
      action: "projects changed",
    });

    return project;
  }

  private seedProject(pid: string): void {
    const cols = defaultColumns();
    checkRoles(cols);
    cols.forEach((c: Column, idx: number) => insertColumn(this.db, pid, c, idx));

    defaultLabels().forEach((l, idx) => {
      this.db.query(`INSERT INTO labels VALUES (?,?,?,?)`).run(pid, l.name, l.color, idx);
    });

    const settings: Omit<Settings, "board" | "me"> & { board?: string; me?: string } = {
      prefix: "KB",
      defaultCol: "todo",
      defaultAssignee: "",
      archiveDays: 0,
      perms: defaultPerms(),
    };
    putMeta(this.db, `settings:${pid}`, settings);
  }

  renameProject(id: string, name: string): void {
    id = this.resolveProjectId(id);
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 64) {
      throw new Error("project name must be 1-64 characters");
    }
    this.write(() => {
      const row = this.db
        .query(`SELECT name FROM projects WHERE id=?`)
        .get(id) as { name: string } | null;
      if (!row) {
        throw new Error(`unknown project ${JSON.stringify(id)}`);
      }
      this.db.query(`UPDATE projects SET name=? WHERE id=?`).run(trimmed, id);
      return {
        pid: id,
        event: {
          id: 0,
          t: 0,
          who: this.userMe,
          via: "ui",
          action: "renamed project",
          detail: `${row.name} → ${trimmed}`,
        },
      };
    });
    this.publish("", {
      id: 0,
      t: Date.now(),
      who: this.userMe,
      via: "ui",
      action: "projects changed",
    });
  }

  removeProject(id: string): void {
    id = this.resolveProjectId(id);
    this.write(() => {
      if (this.project(id).hasOpenHandoffs()) throw new HandoffError("CONFLICT", "Dự án có task đang bàn giao hoặc giữ phiên.");
      const row = this.db.query(`SELECT count(*) AS n FROM projects`).get() as { n: number };
      if (row.n <= 1) {
        throw new Error("can't remove the last project");
      }
      for (const q of [
        `DELETE FROM comments WHERE project=?`,
        `DELETE FROM tasks WHERE project=?`,
        `DELETE FROM columns WHERE project=?`,
        `DELETE FROM labels WHERE project=?`,
        `DELETE FROM events WHERE project=?`,
        `DELETE FROM project_chat_turns WHERE project=?`,
        `DELETE FROM projects WHERE id=?`,
      ]) {
        this.db.query(q).run(id);
      }
      this.db
        .query(`DELETE FROM meta WHERE key IN (?,?)`)
        .run(`settings:${id}`, `seq:${id}`);
      return {
        pid: "",
        event: { id: 0, t: 0, who: this.userMe, via: "ui", action: "" },
      };
    });
    this.publish("", {
      id: 0,
      t: Date.now(),
      who: this.userMe,
      via: "ui",
      action: "projects changed",
    });
  }

  reconcile(pid: string): boolean {
    const tickets = exportTicketsSafe(this, pid);
    const plans = linkPlanFilesForProject(this, pid);
    this.onReconcile?.(pid);
    return tickets && plans;
  }

  refreshPlans(pid: string): void {
    refreshPlansForProject(this, pid);
    this.onRefreshPlans?.(pid);
  }

  search(raw: string, limit = 40): SearchHit[] {
    const parsed = parseSearchQuery(raw);
    const hasTerms = parsed.terms.length > 0;
    const projects = this.projects();
    const members = getMembers(this.db);

    const data: SearchProjectData[] = projects.map((project) => {
      const columns = getColumns(this.db, project.id);
      const descrCol = hasTerms ? "descr" : "'' AS descr";
      const rows = this.db
        .query(
          `SELECT id,title,${descrCol},col,priority,assignee,due,labels,updated,human FROM tasks WHERE project=? ORDER BY pos`
        )
        .all(project.id) as Array<{
        id: string;
        title: string;
        descr: string;
        col: string;
        priority: string;
        assignee: string;
        due: string;
        labels: string;
        updated: number;
        human: number;
      }>;

      const byId = new Map<string, Task & { comments: Array<{ who: string; text: string }> }>();
      const tasks: Array<Task & { comments: Array<{ who: string; text: string }> }> = rows.map(
        (r) => {
          let labels: string[] = [];
          try {
            const p = JSON.parse(r.labels);
            if (Array.isArray(p)) labels = p;
          } catch {
            labels = [];
          }
          const t: Task & { comments: Array<{ who: string; text: string }> } = {
            id: r.id,
            title: r.title,
            description: r.descr,
            column: r.col,
            priority: r.priority,
            ...(r.assignee ? { assignee: r.assignee } : {}),
            ...(r.due ? { due: r.due } : {}),
            labels,
            checklist: [],
            comments: [],
            pos: 0,
            created: 0,
            updated: r.updated,
            ...(r.human ? { human: true } : {}),
          };
          byId.set(t.id, t);
          return t;
        }
      );

      if (hasTerms) {
        const crows = this.db
          .query(`SELECT task_id,who,text FROM comments WHERE project=? ORDER BY id`)
          .all(project.id) as Array<{ task_id: string; who: string; text: string }>;
        for (const cr of crows) {
          byId.get(cr.task_id)?.comments.push({ who: cr.who, text: cr.text });
        }
      }

      return { project, columns, tasks };
    });

    return rankSearch(raw, data, members, limit);
  }

  /**
   * Executes `fn` inside a SQLite transaction, persists any non-empty event,
   * reconciles external files, and publishes the event after commit.
   */
  atomic<T>(fn: () => T, reconcileFailed?: (pid: string) => void): T {
    if (this.effects) {
      const pending = this.effects;
      const size = pending.length;
      try {
        return this.db.transaction(fn)();
      } catch (err) {
        pending.length = size;
        throw err;
      }
    }
    const pending: Array<{ pid: string; event: Event }> = [];
    this.effects = pending;
    let result: T;
    try {
      result = this.db.transaction(fn).immediate();
    } finally {
      this.effects = undefined;
    }
    for (const pid of new Set(pending.map((item) => item.pid).filter(Boolean))) {
      if (!this.reconcile(pid)) reconcileFailed?.(pid);
    }
    for (const item of pending) {
      if (item.event.action) this.publish(item.pid, item.event);
    }
    return result;
  }

  write<T>(fn: () => { pid: string; event: Event; result?: T }): T {
    return this.atomic(() => {
      const outcome = fn();
      if (outcome.event.action) {
        outcome.event.t = Date.now();
        const res = this.db
          .query(
            `INSERT INTO events(project,t,who,via,action,task_id,detail) VALUES (?,?,?,?,?,?,?)`
          )
          .run(
            outcome.pid,
            outcome.event.t,
            outcome.event.who,
            outcome.event.via,
            outcome.event.action,
            outcome.event.taskId ?? "",
            outcome.event.detail ?? ""
          );
        outcome.event.id = Number(res.lastInsertRowid);
      }
      this.effects!.push(outcome);
      return outcome.result as T;
    });
  }
}
