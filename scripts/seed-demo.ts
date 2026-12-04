import os from "node:os";
import path from "node:path";
import { configDir } from "../src/cli/main";
import { KanbanDB } from "../src/store/db";
import type { Check } from "../src/shared/types";

function readFlag(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === `--${name}` && i + 1 < args.length) return args[i + 1];
    if (a.startsWith(prefix)) return a.slice(prefix.length);
  }
  return undefined;
}

function currentUser(): string {
  let raw = "me";
  try {
    raw = os.userInfo().username || raw;
  } catch {
    raw = process.env.USER || process.env.USERNAME || raw;
  }
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  return (cleaned || "me").slice(0, 32);
}

const args = process.argv.slice(2);
const reset = args.includes("--reset");
const dbPath = readFlag(args, "db") || path.join(configDir(), "kanban.db");
const me = currentUser();
const repoDir = path.resolve(import.meta.dir, "..");

const db = KanbanDB.open(dbPath, me);

try {
  if (reset) {
    const tmp = db.addProject("__seed_tmp__", "");
    for (const p of db.projects()) {
      if (p.id === "agent-kanban-bun" || p.id === "atlas-api" || p.dir === repoDir) {
        db.removeProject(p.id);
      }
    }
    var cleanupTmp = () => {
      try {
        db.removeProject(tmp.id);
      } catch {
        // ignore if already removed
      }
    };
    seedAll(cleanupTmp);
  } else {
    seedAll();
  }

  console.log(`Seeded Kanban DB at: ${dbPath}`);
  for (const p of db.projects()) {
    const c = db.project(p.id).counts();
    console.log(`- ${p.id} ("${p.name}"): ${c.open} open / ${c.total} total`);
  }
} finally {
  db.close();
}

function seedAll(afterProjects?: () => void): void {
  const mainProj = db.addProject("agent-kanban-bun", repoDir);
  const sideProj = db.addProject("atlas-api", "");
  afterProjects?.();

  const main = db.project(mainProj.id);

  // Members: human + 3 AI coding agents
  const existingMembers = main.board().members;
  const myMember = existingMembers.find((m) => m.name === me) ?? {
    name: me,
    color: "#c678dd",
    agent: false,
    icon: "user",
  };
  main.saveMembers(me, [
    myMember,
    { name: "claude", color: "#d97757", agent: true, icon: "claude" },
    { name: "codex", color: "#10a37f", agent: true, icon: "codex" },
    { name: "gemini", color: "#4285f4", agent: true, icon: "gemini" },
  ]);

  // Configure AK prefix on main project
  const stMain = main.board().settings;
  main.saveSettings(me, {
    ...stMain,
    board: "agent-kanban-bun",
    prefix: "AK",
  });

  // Labels on main project
  main.saveLabels(me, [
    { name: "feature", color: "#61afef", tasks: 0 },
    { name: "bug", color: "#e06c75", tasks: 0 },
    { name: "perf", color: "#e5c07b", tasks: 0 },
    { name: "ui", color: "#c678dd", tasks: 0 },
    { name: "mcp", color: "#10a37f", tasks: 0 },
    { name: "docs", color: "#56b6c2", tasks: 0 },
  ]);

  if (main.counts().total === 0) {
    // AK-1 (Todo)
    main.createTask(me, "ui", {
      title: "Add keyboard shortcuts for quick card triage",
      description: "Support `J/K` navigation and `1-4` quick column switching on focused cards.",
      column: "todo",
      priority: "medium",
      labels: ["ui", "feature"],
      checklist: [
        "Map keyboard bindings in App.tsx",
        "Add shortcut legend in Search Palette",
        "Ignore shortcuts when typing in inputs",
      ],
    });

    // AK-2 (Todo, Human-only)
    main.createTask(me, "ui", {
      title: "Approve Q2 release checklist & deployment keys",
      description:
        "Sensitive production release step — marked **Human only** so coding agents cannot claim or alter it.",
      column: "todo",
      priority: "high",
      human: true,
      due: "2026-12-20",
      labels: ["docs"],
    });

    // AK-3 (Todo, Urgent bug assigned to codex)
    main.createTask("codex", "mcp", {
      title: "Fix SQLite WAL checkpoint on Windows shutdown",
      description: "Ensure `db.close()` flushes WAL frames cleanly when Ctrl+C terminates `serve`.",
      column: "todo",
      priority: "urgent",
      assignee: "codex",
      labels: ["bug", "perf"],
      checklist: ["Audit SIGINT handler", "Add shutdown checkpoint test"],
    });

    // AK-4 (In Progress, parent with 2 subtasks + partial checklist + comments)
    const t4 = main.createTask("claude", "mcp", {
      title: "GSAP Flip cross-column card flight & agent cues",
      description:
        "Animate remote SSE card transitions across columns using `gsap/Flip` while displaying agent-colored pills and landing glow.",
      column: "doing",
      priority: "high",
      assignee: "claude",
      labels: ["ui", "perf"],
      checklist: [
        "Register Flip plugin in motion.ts",
        "Compute board diff and agent pulse pills",
        "Wire Activity feed slide-in transitions",
        "Verify prefers-reduced-motion fallback",
      ],
    });
    main.updateTask("claude", "mcp", {
      id: t4.id,
      checklist: [
        { text: "Register Flip plugin in motion.ts", done: true },
        { text: "Compute board diff and agent pulse pills", done: true },
        { text: "Wire Activity feed slide-in transitions", done: false },
        { text: "Verify prefers-reduced-motion fallback", done: false },
      ] satisfies Check[],
    });
    main.addComment("claude", "mcp", {
      id: t4.id,
      text: "Registered `Flip` with GPU-only `transform`/`autoAlpha` tweens and removed CSS `transition: transform` on `.card`.",
    });
    main.addComment("codex", "mcp", {
      id: t4.id,
      text: "Verified `diffBoardTasks` ignores project switches and caps FLIP at 12 cards for bulk imports.",
    });

    // AK-5 & AK-6 (Subtasks of AK-4)
    main.createTask("claude", "mcp", {
      title: "Register Flip plugin and diffBoardTasks",
      column: "done",
      priority: "medium",
      assignee: "claude",
      parent: t4.id,
      labels: ["perf"],
    });
    main.createTask("claude", "mcp", {
      title: "Add agent pulse ring & landing glow",
      column: "doing",
      priority: "medium",
      assignee: "claude",
      parent: t4.id,
      labels: ["ui"],
    });

    // AK-7 (In Progress, gemini)
    const t7 = main.createTask("gemini", "mcp", {
      title: "Streamable HTTP MCP tool rate-limit guardrails",
      description: "Prevent runaway retry loops when MCP agents hit permission errors.",
      column: "doing",
      priority: "medium",
      assignee: "gemini",
      labels: ["mcp", "feature"],
      checklist: ["Audit tool schema hints", "Log structured permission errors", "Add integration test"],
    });
    main.updateTask("gemini", "mcp", {
      id: t7.id,
      checklist: [
        { text: "Audit tool schema hints", done: true },
        { text: "Log structured permission errors", done: false },
        { text: "Add integration test", done: false },
      ] satisfies Check[],
    });
    main.addComment("gemini", "mcp", {
      id: t7.id,
      text: "Verified MCP HTTP handler returns clear guidance without triggering retries.",
    });

    // AK-8 (Review, complete with Mermaid implementation plan awaiting approval & passage comment)
    const planBody = `# Two-Way Plan Sync Architecture

## Overview
Keep implementation plans in SQLite in sync with \`.agent-kanban/plans/\` Markdown files so humans can review plans both on the web UI and directly inside Git diffs.

## Data Flow

\`\`\`mermaid
flowchart LR
  Agent[AI Agent MCP] -->|set_plan| DB[(SQLite kanban.db)]
  DB -->|SSE event| UI[SolidJS Plans Viewer]
  DB -->|reconcile| FS[.agent-kanban/plans/*.md]
  UI -->|approve / comment| DB
  FS -->|refreshPlans on read| DB
\`\`\`

## Guardrails
- Reject path traversal and symlinks outside the repository root.
- Preserve version history cleanly on plan edits; require human approval before implementation.`;

    const t8 = main.createTask("claude", "mcp", {
      title: "Two-way plan sync with passage comments",
      description: "Sync Markdown & HTML plans cleanly with anchor-based passage comments.",
      column: "review",
      priority: "high",
      assignee: "claude",
      link: "https://github.com/Rishang/agent-kanban/pull/42",
      labels: ["feature", "mcp"],
      checklist: [
        "Implement .agent-kanban/plans exporter",
        "Support anchor quote/section comments",
        "Add unit tests for traversal & staleness",
      ],
    });
    main.updateTask(me, "ui", {
      id: t8.id,
      checklist: [
        { text: "Implement .agent-kanban/plans exporter", done: true },
        { text: "Support anchor quote/section comments", done: true },
        { text: "Add unit tests for traversal & staleness", done: true },
      ],
    });
    main.setPlan("claude", "mcp", {
      id: t8.id,
      body: planBody,
      status: "awaiting",
    });
    main.addComment(me, "ui", {
      id: t8.id,
      text: "Great diagram — let's double check symlink cleanup on Windows too.",
      anchor: {
        quote: "Reject path traversal and symlinks outside the repository root.",
        section: "Guardrails",
        planVersion: 1,
      },
    });

    // AK-9 (Done)
    const t9 = main.createTask("codex", "mcp", {
      title: "Offline Markdown, Mermaid & Highlight.js bundle",
      description: "Bundle marked, DOMPurify, Mermaid, and highlight.js locally with zero CDN requests.",
      column: "done",
      priority: "medium",
      assignee: "codex",
      labels: ["ui", "perf"],
      checklist: ["Bundle mermaid offline", "Sanitize HTML output with DOMPurify"],
    });
    main.updateTask(me, "ui", {
      id: t9.id,
      checklist: [
        { text: "Bundle mermaid offline", done: true },
        { text: "Sanitize HTML output with DOMPurify", done: true },
      ],
    });
    main.setPlan("codex", "mcp", {
      id: t9.id,
      body: "# Offline Assets\n\nAll Markdown & Mermaid rendering dependencies are bundled locally in Vite.",
      status: "awaiting",
    });
    main.setPlan(me, "ui", { id: t9.id, status: "approved", version: 1 });
    main.setPlan("codex", "mcp", { id: t9.id, status: "implemented" });

    // AK-10 (Done)
    main.createTask(me, "ui", {
      title: "Single-binary Bun compile with embedded dist assets",
      description: "Compile CLI, backend server, MCP endpoint, and built SolidJS SPA into `bin/agent-kanban.exe`.",
      column: "done",
      priority: "high",
      assignee: "claude",
      labels: ["feature"],
    });
  }

  // Second project (atlas-api) for multi-project switching & Ctrl+K search
  const side = db.project(sideProj.id);
  const stSide = side.board().settings;
  side.saveSettings(me, {
    ...stSide,
    board: "atlas-api",
    prefix: "AT",
  });

  if (side.counts().total === 0) {
    side.createTask(me, "ui", {
      title: "Implement JWT key rotation endpoint",
      column: "todo",
      priority: "high",
      assignee: "codex",
      labels: ["feature"],
    });
    side.createTask("claude", "mcp", {
      title: "Optimize Postgres connection pool warm-up",
      column: "doing",
      priority: "urgent",
      assignee: "claude",
      labels: ["chore"],
    });
    side.createTask(me, "ui", {
      title: "Document OpenAPI webhook payload schemas",
      column: "review",
      priority: "medium",
      assignee: "gemini",
      labels: ["docs"],
    });
    side.createTask(me, "ui", {
      title: "Configure automated staging smoke checks",
      column: "done",
      priority: "low",
      labels: ["chore"],
    });
  }
}
