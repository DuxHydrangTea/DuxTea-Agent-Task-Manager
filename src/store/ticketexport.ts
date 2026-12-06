import { closeSync, mkdirSync, openSync, readdirSync, readSync, unlinkSync } from "node:fs";
import path from "node:path";
import { TICKET_STORAGE_FILES, finishedSet } from "../shared/constants";
import type { Task } from "../shared/types";
import type { TaskManagerDB } from "./db";
import { planFile, writeFileAtomic } from "./planfile";
import { getColumns, getSettings, getTasks } from "./store";
import {
  TICKET_DIR,
  TICKET_HEADER,
  renderTicket,
  ticketColsMap,
  ticketFileOf,
} from "./ticketfile";

function projectDir(db: TaskManagerDB, pid: string): string {
  const row = db.db
    .query(`SELECT dir FROM projects WHERE id=?`)
    .get(pid) as { dir: string } | null;
  return row?.dir ?? "";
}

function isGeneratedTicket(filePath: string): boolean {
  try {
    const fd = openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(Buffer.byteLength(TICKET_HEADER));
      const n = readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, n).toString("utf8") === TICKET_HEADER;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function renderTickets(db: TaskManagerDB, pid: string): Map<string, string> {
  const cols = getColumns(db.db, pid);
  const tasks = getTasks(db.db, pid, true);
  const finished = finishedSet(cols);
  const tcols = ticketColsMap(cols);
  const subs = new Map<string, Task[]>();

  for (const t of tasks) {
    if (t.parent) {
      const arr = subs.get(t.parent) ?? [];
      arr.push(t);
      subs.set(t.parent, arr);
    }
  }

  const want = new Map<string, string>();
  for (const t of tasks) {
    if (finished.has(t.column)) continue;
    const content = renderTicket(ticketFileOf(t, tcols, subs.get(t.id) ?? []));
    want.set(`${t.id}.yml`, content);
  }
  return want;
}

export function syncTicketFiles(db: TaskManagerDB, pid: string): void {
  const dir = projectDir(db, pid);
  if (!dir) return;

  let st;
  try {
    st = getSettings(db.db, pid);
  } catch {
    return;
  }

  const want =
    st.ticketStorage === TICKET_STORAGE_FILES ? renderTickets(db, pid) : new Map<string, string>();

  const { abs: tdir } = planFile(dir, TICKET_DIR);
  if (want.size > 0) {
    mkdirSync(tdir, { recursive: true });
  }

  for (const [name, content] of want.entries()) {
    writeFileAtomic(path.join(tdir, name), content);
  }

  try {
    const entries = readdirSync(tdir, { withFileTypes: true });
    for (const ent of entries) {
      if (want.has(ent.name) || !ent.isFile() || !ent.name.endsWith(".yml")) {
        continue;
      }
      const abs = path.join(tdir, ent.name);
      if (isGeneratedTicket(abs)) {
        unlinkSync(abs);
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
}

export function exportTicketsSafe(db: TaskManagerDB, pid: string): boolean {
  try {
    syncTicketFiles(db, pid);
    return true;
  } catch (err) {
    console.error(`ticket files (${pid}): ${(err as Error).message}`);
    return false;
  }
}
