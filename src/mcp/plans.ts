import type { Comment, Task } from "../shared/types";

const DROP_RE = /<(script|style|head|nav)\b[\s\S]*?<\/\1>/gi;
const TAG_RE = /<[^>]*>/g;
const BLANK_RE = /\n\s*\n\s*/g;
const MD_H1_RE = /^#\s+(.+)$/m;
const HTML_H1_RE = /<h1[^>]*>([\s\S]*?)<\/h1>/i;
const LEDE_RE = /<p[^>]*class="[^"]*\blede\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i;
const TOKEN_RE = /[\p{L}\p{N}_]+/gu;

export function oneLine(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

export function planText(page: string): string {
  const stripped = page.replace(DROP_RE, "").replace(TAG_RE, "");
  const unescaped = stripped
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&");
  return unescaped.replace(BLANK_RE, "\n").trim();
}

function plainLine(s: string): string {
  return oneLine(planText(s));
}

interface PlanDoc {
  task: Task;
  title: string;
  desc: string;
  text: string;
}

function newPlanDoc(t: Task): PlanDoc {
  const d: PlanDoc = { task: t, title: t.title, desc: "", text: "" };
  const plan = t.plan ?? "";
  if (t.planFormat === "html") {
    d.text = planText(plan);
    const h1 = plan.match(HTML_H1_RE);
    if (h1) d.title = plainLine(h1[1]);
    const lede = plan.match(LEDE_RE);
    if (lede) d.desc = plainLine(lede[1]);
  } else {
    d.text = plan;
    let rest = plan;
    const h1 = plan.match(MD_H1_RE);
    if (h1 && h1.index !== undefined) {
      d.title = h1[1].trim();
      rest = plan.slice(h1.index + h1[0].length);
    }
    for (const para of rest.split(/\r?\n\r?\n/)) {
      const p = para.trim();
      if (p && !"#<|`>-".includes(p[0])) {
        d.desc = plainLine(p);
        break;
      }
    }
  }
  if (d.desc.length > 220) {
    const cut = d.desc.slice(0, 220).lastIndexOf(" ");
    d.desc = `${d.desc.slice(0, cut > 0 ? cut : 220)}…`;
  }
  return d;
}

function tokens(s: string): string[] {
  return s.toLowerCase().match(TOKEN_RE) ?? [];
}

function bm25(docs: PlanDoc[], query: string): number[] {
  const q = tokens(query);
  const tf: Array<Map<string, number>> = [];
  const lens: number[] = [];
  const df = new Map<string, number>();
  let avg = 0;

  for (const d of docs) {
    const map = new Map<string, number>();
    const ts = tokens(`${d.title} ${d.title} ${d.desc} ${d.text}`);
    for (const t of ts) map.set(t, (map.get(t) ?? 0) + 1);
    for (const t of map.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    tf.push(map);
    lens.push(ts.length);
    avg += ts.length;
  }
  if (docs.length > 0) avg /= docs.length;

  const scores = new Array<number>(docs.length).fill(0);
  const n = docs.length;
  for (let i = 0; i < docs.length; i++) {
    for (const t of q) {
      const f = tf[i].get(t) ?? 0;
      if (f === 0) continue;
      const dfVal = df.get(t) ?? 0;
      const idf = Math.log(1 + (n - dfVal + 0.5) / (dfVal + 0.5));
      scores[i] += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * lens[i]) / Math.max(avg, 1)));
    }
  }
  return scores;
}

function compilePlanRegex(raw: string): RegExp {
  let pattern = raw;
  let flags = "";
  if (pattern.startsWith("(?i)")) {
    pattern = pattern.slice(4);
    flags = "i";
  }
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(`bad regex: ${(err as Error).message}`);
  }
}

export interface PlansQueryInput {
  q?: string;
  regex?: string;
  status?: string;
  limit?: number;
}

export function listPlansText(tasks: Task[], input: PlansQueryInput, link: string): string {
  const re = input.regex ? compilePlanRegex(input.regex) : null;
  const statusFilter = (input.status ?? "").toLowerCase();
  const docs = tasks
    .filter(
      (t) =>
        Boolean(t.plan) &&
        !t.human &&
        (!statusFilter || (t.planStatus ?? "").toLowerCase() === statusFilter)
    )
    .map(newPlanDoc);

  const hasQuery = Boolean(input.q?.trim());
  const scores = hasQuery ? bm25(docs, input.q!) : null;

  interface Hit {
    d: PlanDoc;
    score: number;
    line: string;
  }
  const hits: Hit[] = [];

  docs.forEach((d, idx) => {
    const score = scores ? scores[idx] : 0;
    if (scores && score === 0) return;

    let line = "";
    if (re) {
      const all = `${d.title}\n${d.desc}\n${d.text}`;
      const m = re.exec(all);
      if (!m) return;
      const start = all.lastIndexOf("\n", m.index) + 1;
      let end = all.indexOf("\n", m.index + m[0].length);
      if (end < 0) end = all.length;
      line = all.slice(start, end).trim();
      if (line.length > 160) line = `${line.slice(0, 160)}…`;
    }
    hits.push({ d, score, line });
  });

  if (scores) {
    hits.sort((a, b) => b.score - a.score);
  } else {
    hits.sort((a, b) => b.d.task.updated - a.d.task.updated);
  }

  const limit = input.limit && input.limit > 0 ? input.limit : 20;
  const total = hits.length;
  const shown = hits.slice(0, limit);

  const lines: string[] = [];
  let head = `${total} plan(s)`;
  if (total > shown.length) head += `, showing ${shown.length}`;
  head += `; get_plan id for the full plan; task url = ${link}<id>`;
  lines.push(head);

  for (const h of shown) {
    const t = h.d.task;
    let row = `${t.id} {plan v${t.planVersion ?? 0} ${t.planStatus ?? ""}} ${JSON.stringify(h.d.title)}`;
    if (h.d.title !== t.title) row += ` · task ${JSON.stringify(t.title)}`;
    if (h.d.desc) row += ` — ${h.d.desc}`;
    if (h.line) row += `\n  match: ${h.line}`;
    lines.push(row);
  }
  return lines.join("\n");
}

export function planComments(t: Task): string {
  const replies = new Map<number, Comment[]>();
  for (const c of t.comments) {
    if (c.replyTo) {
      const arr = replies.get(c.replyTo) ?? [];
      arr.push(c);
      replies.set(c.replyTo, arr);
    }
  }
  const rows: string[] = [];
  for (const c of t.comments) {
    if (!c.quote || c.replyTo || c.resolved) continue;
    const sec = c.section ? `[${c.section}] ` : "";
    const ver = c.planVersion !== t.planVersion ? ` (made on v${c.planVersion})` : "";
    rows.push(`- #${c.id} ${sec}${JSON.stringify(c.quote)}${ver}, ${c.who}: ${oneLine(c.text)}`);
    for (const r of replies.get(c.id) ?? []) {
      rows.push(`  - ${r.who}: ${oneLine(r.text)}`);
    }
  }
  if (rows.length === 0) return "";
  return `\n\n---\nOpen comments on passages of this plan (${rows.length}). Revise the plan for each, then answer with add_comment reply_to=<#id>; a human resolves them on the board:\n${rows.join("\n")}`;
}
