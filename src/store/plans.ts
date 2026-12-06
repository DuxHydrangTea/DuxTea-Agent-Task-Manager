import { lstatSync, statSync } from "node:fs";
import path from "node:path";
import { PLAN_APPROVED, PLAN_STATUSES, PLAN_STORAGE_FILES } from "../shared/constants";
import type { PlanInput, Task } from "../shared/types";
import type { TaskManagerDB } from "./db";
import {
  MAX_PLAN,
  newPlanPath,
  parsePlan,
  planFile,
  readPlanFile,
  writePlanFile,
} from "./planfile";
import { getSettings, getTask, getTasks, isHTMLPlan } from "./store";

const planModCache = new Map<string, string>();

function projectDir(db: TaskManagerDB, pid: string): string {
  const row = db.db
    .query(`SELECT dir FROM projects WHERE id=?`)
    .get(pid) as { dir: string } | null;
  return row?.dir ?? "";
}

export function setPlanOnStore(
  kdb: TaskManagerDB,
  pid: string,
  who: string,
  via: string,
  input: PlanInput
): Task {
  return kdb.write(() => {
    const t = getTask(kdb.db, pid, input.id);
    const st = getSettings(kdb.db, pid);
    const dir = projectDir(kdb, pid);
    const filesMode = st.planStorage === PLAN_STORAGE_FILES;

    let bodyInput = input.body;
    if (input.path) {
      if (bodyInput !== undefined) {
        throw new Error("give path or body, not both");
      }
      const { content, rel } = readPlanFile(dir, input.path);
      bodyInput = content;
      if (filesMode) {
        t.planPath = rel;
      }
    }

    let status = (input.status ?? "").trim().toLowerCase();
    if (bodyInput === undefined && !status) {
      throw new Error("give body, status or both");
    }

    let changed = false;
    if (bodyInput !== undefined) {
      const parsed = parsePlan(bodyInput);
      const body = parsed.body;
      let fm = parsed.status;
      if (Buffer.byteLength(body, "utf8") > MAX_PLAN) {
        throw new Error("plan is over 1 MB; trim it or split the task");
      }
      if (
        via === "ui" &&
        input.version &&
        input.version !== (t.planVersion ?? 0) &&
        body !== (t.plan ?? "")
      ) {
        throw new Error(
          `the plan changed since you opened it (now v${t.planVersion ?? 0}); reload to see it, then edit again`
        );
      }
      if (via !== "ui" && fm !== "draft" && fm !== "awaiting" && fm !== "superseded") {
        fm = "";
      }

      if (body === "") {
        const now = Date.now();
        kdb.db
          .query(
            `UPDATE tasks SET plan='',plan_status='',plan_path='',plan_approved=0,plan_updated=0,updated=? WHERE project=? AND id=?`
          )
          .run(now, pid, t.id);
        delete t.plan;
        delete t.planStatus;
        delete t.planPath;
        delete t.planFormat;
        t.planApproved = 0;
        t.planUpdated = 0;
        t.updated = now;
        return {
          pid,
          event: { id: 0, t: 0, who, via, action: "removed the plan of", taskId: t.id },
          result: t,
        };
      }

      const old = t.plan ?? "";
      if (!status && body !== old) {
        status = fm;
      }
      changed = body !== old;
      if (changed && filesMode && t.planPath && !input.path && via !== "file") {
        try {
          const { content } = readPlanFile(dir, t.planPath);
          if (parsePlan(content).body !== old) {
            throw new Error(
              `${t.planPath} changed in the repo since the board last read it; reload to see it, then edit again`
            );
          }
        } catch (err) {
          if ((err as Error).message.includes("changed in the repo")) throw err;
        }
      }

      if (changed) {
        t.plan = body;
        t.planVersion = (t.planVersion ?? 0) + 1;
        t.planFormat = isHTMLPlan(body) ? "html" : undefined;
        if (!status) status = "awaiting";
      }
    }

    if (!t.plan) {
      throw new Error(`${t.id} has no plan yet; send its body first`);
    }
    if (!status) {
      status = t.planStatus ?? "";
    }
    if (!(PLAN_STATUSES as readonly string[]).includes(status)) {
      throw new Error(
        `plan status ${JSON.stringify(status)} is not one of: ${PLAN_STATUSES.join(", ")}`
      );
    }
    if (
      status === PLAN_APPROVED &&
      via !== "ui" &&
      (changed || t.planStatus !== PLAN_APPROVED)
    ) {
      throw new Error(
        "only a human can approve a plan, on the board; set status awaiting and ask the user to review it"
      );
    }

    const seen = changed ? (t.planVersion ?? 0) - 1 : (t.planVersion ?? 0);
    if (
      status === PLAN_APPROVED &&
      via === "ui" &&
      t.planStatus !== PLAN_APPROVED &&
      (input.version ?? 0) !== seen
    ) {
      throw new Error(
        `the plan changed since you opened it (now v${t.planVersion ?? 0}); review it again before approving`
      );
    }

    if (via !== "ui") {
      if (
        status === "implemented" &&
        (t.planApproved ?? 0) !== (t.planVersion ?? 0) &&
        (changed || status !== t.planStatus)
      ) {
        if ((t.planApproved ?? 0) > 0 && t.planStatus === "implemented-deviations" && !changed) {
          throw new Error(
            `v${t.planApproved} was approved and v${t.planVersion} records deviations from it, so the plan stays implemented-deviations; that is its final status (ask the user to approve v${t.planVersion} if it should count as implemented as planned)`
          );
        }
        throw new Error(
          "this version of the plan was never approved; ask the user to approve it on the board, or mark it implemented-deviations if the build departed from the approved one"
        );
      }
      if (
        status === "implemented-deviations" &&
        (t.planApproved ?? 0) === 0 &&
        status !== t.planStatus
      ) {
        throw new Error(
          "this plan was never approved; it can't be implemented yet. Ask the user to approve it on the board"
        );
      }
    }

    if (status === PLAN_APPROVED) {
      t.planApproved = t.planVersion;
    }
    if (filesMode && !t.planPath && dir && !isHTMLPlan(t.plan)) {
      t.planPath = newPlanPath(t);
    }

    const statusChanged = status !== (t.planStatus ?? "");
    if (!changed && !statusChanged && !input.path) {
      return {
        pid,
        event: { id: 0, t: 0, who, via, action: "" },
        result: t,
      };
    }

    const now = Date.now();
    t.planStatus = status;
    t.updated = now;
    t.planUpdated = now;

    kdb.db
      .query(
        `UPDATE tasks SET plan=?,plan_status=?,plan_version=?,plan_path=?,plan_approved=?,plan_updated=?,updated=? WHERE project=? AND id=?`
      )
      .run(
        t.plan,
        t.planStatus,
        t.planVersion ?? 0,
        t.planPath ?? "",
        t.planApproved ?? 0,
        t.planUpdated,
        t.updated,
        pid,
        t.id
      );

    if (filesMode && t.planPath) {
      writePlanFile(
        dir,
        t.planPath,
        t.plan,
        t.planStatus,
        !changed || via === "file" || Boolean(input.path)
      );
    }

    if (!changed && !statusChanged) {
      return {
        pid,
        event: { id: 0, t: 0, who, via, action: "linked the plan of", taskId: t.id, detail: t.planPath },
        result: t,
      };
    }
    const detail = `v${t.planVersion} · ${status}`;
    return {
      pid,
      event: {
        id: 0,
        t: 0,
        who,
        via,
        action: changed ? "updated the plan of" : "marked the plan of",
        taskId: t.id,
        detail,
      },
      result: t,
    };
  });
}

export function refreshPlansForProject(kdb: TaskManagerDB, pid: string): void {
  const dir = projectDir(kdb, pid);
  if (!dir) return;
  let st;
  try {
    st = getSettings(kdb.db, pid);
  } catch {
    return;
  }
  if (st.planStorage !== PLAN_STORAGE_FILES) return;

  const rows = kdb.db
    .query(`SELECT id,plan_path,plan FROM tasks WHERE project=? AND plan_path<>''`)
    .all(pid) as Array<{ id: string; plan_path: string; plan: string }>;

  for (const r of rows) {
    const abs = path.join(dir, r.plan_path);
    const key = `${pid}|${r.plan_path}`;
    let stamp = "";
    try {
      const fi = statSync(abs);
      stamp = `${fi.mtimeMs}:${fi.size}`;
    } catch {
      continue;
    }
    if (planModCache.get(key) === stamp) continue;

    let content = "";
    try {
      content = readPlanFile(dir, r.plan_path).content;
    } catch {
      continue;
    }
    planModCache.set(key, stamp);
    const { body } = parsePlan(content);
    if (body && body !== r.plan) {
      setPlanOnStore(kdb, pid, kdb.me(), "file", { id: r.id, body: content });
    }
  }
}

export function linkPlanFilesForProject(kdb: TaskManagerDB, pid: string): boolean {
  const dir = projectDir(kdb, pid);
  if (!dir) return true;
  let st;
  try {
    st = getSettings(kdb.db, pid);
  } catch {
    return false;
  }
  if (st.planStorage !== PLAN_STORAGE_FILES) return true;

  let complete = true;
  const tasks = getTasks(kdb.db, pid, false);
  for (const t of tasks) {
    if (!t.plan || t.planPath || isHTMLPlan(t.plan)) continue;
    const rel = newPlanPath(t);
    try {
      const { abs } = planFile(dir, rel);
      try {
        lstatSync(abs);
        continue; // file already exists on disk; don't overwrite
      } catch {
        // file doesn't exist yet -> create it
      }
      writePlanFile(dir, rel, t.plan, t.planStatus ?? "awaiting", false);
      kdb.db
        .query(`UPDATE tasks SET plan_path=? WHERE project=? AND id=?`)
        .run(rel, pid, t.id);
    } catch {
      complete = false;
    }
  }
  return complete;
}
