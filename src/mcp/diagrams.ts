const MERMAID_FENCE_RE = /```mermaid[ \t]*\r?\n([\s\S]*?)```/g;
const FLOW_NODE_RE = /\b([A-Za-z_]\w*)\s*(?:\[|\(|\{|-->|---|-\.|==>)/g;
const FLOW_LABEL_RE = /\w\s*(?:\[\[|\[|\(\(|\(|\{)([^"\]\)\}]*)[\]\)\}]/g;
const ER_REL_RE = /^\s*\w+\s+[|}o]{1,2}(?:--|\.\.)[|{o]{1,2}\s+\w+\s*:\s*\S/;
const FLOW_DIR_RE = /^(?:flowchart|graph)\s+(?:TB|TD|BT|LR|RL)\b/;
const DIAGRAM_TYPES = [
  "flowchart",
  "graph",
  "sequenceDiagram",
  "stateDiagram-v2",
  "stateDiagram",
  "erDiagram",
  "classDiagram",
  "mindmap",
];

export function checkDiagram(src: string): string[] {
  const lines: string[] = [];
  for (const raw of src.split(/\r?\n/)) {
    const t = raw.trim();
    if ((t && !t.startsWith("%%")) || t.startsWith("%%{")) {
      lines.push(t);
    }
  }
  if (lines.length === 0) {
    return ["empty diagram"];
  }

  const problems: string[] = [];
  const kind = DIAGRAM_TYPES.find((t) => lines[0].startsWith(t)) ?? "";
  if (!kind) {
    problems.push(
      `first line ${JSON.stringify(lines[0])} is not a diagram type: use flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram or mindmap`
    );
    return problems;
  }

  if (kind === "graph") {
    problems.push("use flowchart instead of graph");
  }
  if ((kind === "flowchart" || kind === "graph") && !FLOW_DIR_RE.test(lines[0])) {
    problems.push("flowchart needs a direction: flowchart LR (or TD)");
  }

  const nodes = new Set<string>();
  let braces = 0;

  lines.forEach((l, idx) => {
    const n = idx + 1;
    if (l.startsWith("%%{")) {
      problems.push(
        `line ${n}: no %%{init}%% themes or colours; the board styles diagrams itself`
      );
    }
    const quoteCount = (l.match(/"/g) ?? []).length;
    if (quoteCount % 2 === 1) {
      problems.push(`line ${n}: unbalanced quote: ${l}`);
    }

    if (kind === "flowchart" || kind === "graph") {
      if (
        idx === 0 ||
        l.startsWith("classDef ") ||
        l.startsWith("class ") ||
        l.startsWith("style ")
      ) {
        return;
      }
      if (!l.startsWith("subgraph ")) {
        for (const m of l.matchAll(FLOW_NODE_RE)) {
          nodes.add(m[1]);
        }
      }
      for (const m of l.matchAll(FLOW_LABEL_RE)) {
        if (/[(){}[\]]/.test(m[1])) {
          problems.push(`line ${n}: quote labels with punctuation: A["..."]`);
          break;
        }
      }
    } else if (kind === "erDiagram") {
      if (l.includes("--") || l.includes("..")) {
        if (!ER_REL_RE.test(l)) {
          problems.push(`line ${n}: relation should read A ||--o{ B : label`);
        }
      } else {
        braces += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length;
      }
    } else if (kind === "classDiagram") {
      braces += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length;
    }
  });

  if (braces !== 0) {
    problems.push("unbalanced { }");
  }
  if (nodes.size > 15) {
    problems.push(`${nodes.size} nodes: split it, over about 15 is hard to read`);
  }
  return problems;
}

export function validateDiagrams(md: string, single: boolean): string {
  const blocks: string[] = [];
  if (single) {
    blocks.push(md);
  } else {
    for (const m of md.matchAll(MERMAID_FENCE_RE)) {
      blocks.push(m[1]);
    }
    if (blocks.length === 0) {
      return "no mermaid blocks found";
    }
  }

  const out: string[] = [];
  let bad = 0;
  blocks.forEach((b, i) => {
    const problems = checkDiagram(b);
    if (problems.length > 0) {
      bad++;
      out.push(`diagram ${i + 1}:\n  - ${problems.join("\n  - ")}`);
    }
  });

  if (bad === 0) {
    return `${blocks.length} diagram(s): no known problems (heuristic check, not a full mermaid parse)`;
  }
  return `${out.join("\n")}\nfix these, then validate again`;
}
