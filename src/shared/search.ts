import { closedColumnIn, doneColumn, finishedSet } from "./constants";
import type { Column, Comment, Member, Project, SearchHit, Task } from "./types";

export interface ParsedQuery {
  terms: string[];
  label: string[];
  who: string[];
  col: string[];
  prio: string[];
  project: string[];
  status: string[];
}

export function parseSearchQuery(raw: string): ParsedQuery {
  const out: ParsedQuery = {
    terms: [],
    label: [],
    who: [],
    col: [],
    prio: [],
    project: [],
    status: [],
  };
  const fields = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  for (const f of fields) {
    const colon = f.indexOf(":");
    const hasColon = colon !== -1;
    const k = hasColon ? f.slice(0, colon) : "";
    const v = hasColon ? f.slice(colon + 1) : "";

    if (f.startsWith("@") && f.length > 1) {
      out.who.push(f.slice(1));
    } else if (f.startsWith("#") && f.length > 1) {
      out.label.push(f.slice(1));
    } else if (hasColon && v && (k === "label" || k === "l")) {
      out.label.push(v);
    } else if (hasColon && v && (k === "assignee" || k === "a")) {
      out.who.push(v);
    } else if (hasColon && v && (k === "col" || k === "column" || k === "status" || k === "in")) {
      out.col.push(v);
    } else if (hasColon && v && (k === "prio" || k === "priority" || k === "p")) {
      out.prio.push(v);
    } else if (hasColon && v && (k === "project" || k === "proj")) {
      out.project.push(v);
    } else if (hasColon && v && k === "is") {
      out.status.push(v);
    } else {
      out.terms.push(f);
    }
  }
  return out;
}

function anyMatch(vals: string[], pred: (v: string) => boolean): boolean {
  return vals.length === 0 || vals.some(pred);
}

function makeSnippet(text: string, term: string): string {
  const lower = text.toLowerCase();
  const idx = lower.indexOf(term);
  if (idx < 0) return "";
  const start = Math.max(0, idx - 50);
  const end = Math.min(text.length, idx + term.length + 70);
  let s = text.slice(start, end).trim().replace(/\s+/g, " ");
  if (start > 0) s = `…${s}`;
  if (end < text.length) s = `${s}…`;
  return s;
}

export interface SearchProjectData {
  project: Project;
  columns: Column[];
  tasks: Array<Task & { comments: Array<Pick<Comment, "who" | "text">> }>;
}

export function rankSearch(
  raw: string,
  projectsData: SearchProjectData[],
  members: Member[],
  limit = 40
): SearchHit[] {
  const q = parseSearchQuery(raw);
  const today = new Date().toISOString().slice(0, 10);
  const hits: Array<SearchHit & { _score: number }> = [];

  for (const pd of projectsData) {
    const p = pd.project;
    if (
      !anyMatch(
        q.project,
        (v) => p.id.startsWith(v) || p.name.toLowerCase().startsWith(v)
      )
    ) {
      continue;
    }

    const fin = finishedSet(pd.columns);
    const done = doneColumn(pd.columns);
    const closed = closedColumnIn(pd.columns);
    const colNames = new Map<string, string>();
    for (const c of pd.columns) colNames.set(c.id, c.name);

    for (const t of pd.tasks) {
      const cname = (colNames.get(t.column) ?? "").toLowerCase();
      const passes =
        anyMatch(q.label, (v) => t.labels.some((l) => l.toLowerCase().startsWith(v))) &&
        anyMatch(
          q.who,
          (v) => (v === "none" && !t.assignee) || Boolean(t.assignee && t.assignee.startsWith(v))
        ) &&
        anyMatch(q.col, (v) => t.column.startsWith(v) || cname.startsWith(v)) &&
        anyMatch(q.prio, (v) => t.priority.startsWith(v)) &&
        anyMatch(q.status, (v) => {
          switch (v) {
            case "open":
              return !fin.has(t.column);
            case "done":
              return Boolean(done && t.column === done.id);
            case "closed":
              return Boolean(closed && t.column === closed.id);
            case "human":
              return Boolean(t.human);
            case "agent":
              return members.some((m) => m.name === t.assignee && Boolean(m.agent));
            case "unassigned":
              return !t.assignee;
            case "overdue":
              return Boolean(t.due && !fin.has(t.column) && t.due < today);
            default:
              return false;
          }
        });

      if (!passes) continue;

      let score = 0;
      let where: string | undefined;
      let snippet: string | undefined;
      let matched = true;

      for (const term of q.terms) {
        const id = t.id.toLowerCase();
        const title = t.title.toLowerCase();
        const descr = t.description.toLowerCase();
        let best = 0;

        if (id === term) {
          best = 100;
          where = "id";
        } else if (id.startsWith(term)) {
          best = 40;
        }

        if (title.includes(term)) {
          const sc = title.startsWith(term) || title.includes(` ${term}`) ? 18 : 12;
          best = Math.max(best, sc);
        }

        if (t.labels.some((l) => l.toLowerCase().includes(term))) {
          best = Math.max(best, 6);
        }

        if (best === 0 && descr.includes(term)) {
          best = 4;
          where = "description";
          snippet = makeSnippet(t.description, term);
        }

        if (best === 0) {
          for (const c of t.comments) {
            if (c.text.toLowerCase().includes(term)) {
              best = 2;
              where = `comment by ${c.who}`;
              snippet = makeSnippet(c.text, term);
              break;
            }
          }
        }

        if (best === 0) {
          matched = false;
          break;
        }
        score += best;
      }

      if (!matched) continue;
      if (!fin.has(t.column)) score += 1;

      hits.push({
        project: p.id,
        projectName: p.name,
        id: t.id,
        title: t.title,
        column: t.column,
        columnName: colNames.get(t.column) ?? t.column,
        priority: t.priority,
        ...(t.assignee ? { assignee: t.assignee } : {}),
        labels: t.labels,
        ...(t.human ? { human: true } : {}),
        updated: t.updated,
        ...(where ? { where } : {}),
        ...(snippet ? { snippet } : {}),
        _score: score,
      });
    }
  }

  hits.sort((a, b) => b._score - a._score || b.updated - a.updated);
  return hits.slice(0, limit).map(({ _score: _, ...hit }) => hit);
}
