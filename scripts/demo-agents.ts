import type { Board, ProjectSummary, Task } from "../src/shared/types";

const BASE = (process.env.AGENT_KANBAN_URL || "http://127.0.0.1:7777").replace(/\/+$/, "");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let rpcSeq = 1;
const startedAt = Date.now();

function log(actor: string, msg: string): void {
  const sec = ((Date.now() - startedAt) / 1000).toFixed(1).padStart(4, " ");
  console.log(`[${sec}s] [${actor.padEnd(6)}] ${msg}`);
}

async function checkHealth(): Promise<void> {
  try {
    const res = await fetch(`${BASE}/api/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    console.error(`Server unreachable at ${BASE}/api/health (${(err as Error).message}).`);
    console.error("Start the server first: .\\bin\\agent-kanban.exe serve (or bun run dev)");
    process.exit(1);
  }
}

async function pickProject(): Promise<string> {
  const res = await fetch(`${BASE}/api/projects`);
  const data = (await res.json()) as { projects?: ProjectSummary[] };
  const projects = data.projects ?? [];
  if (projects.length === 0) {
    throw new Error("No projects found. Run `bun run seed:demo --reset` first.");
  }
  const preferred = projects.find((p) => p.id === "agent-kanban-bun") ?? projects[0];
  return preferred.id;
}

async function loadBoard(pid: string): Promise<Board> {
  const res = await fetch(`${BASE}/api/p/${encodeURIComponent(pid)}/board`);
  if (!res.ok) throw new Error(`GET board failed: ${res.status}`);
  return (await res.json()) as Board;
}

async function callMcp(
  pid: string,
  agent: string,
  name: string,
  args: Record<string, unknown>
): Promise<string | null> {
  try {
    const res = await fetch(
      `${BASE}/mcp?agent=${encodeURIComponent(agent)}&project=${encodeURIComponent(pid)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: rpcSeq++,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }
    );
    const json = (await res.json()) as {
      error?: { message?: string };
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
    };
    const text = json.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
    if (json.error || json.result?.isError) {
      log(agent, `warn (${name}): ${json.error?.message || text}`);
      return null;
    }
    return text;
  } catch (err) {
    log(agent, `warn (${name}): ${(err as Error).message}`);
    return null;
  }
}

function findTask(tasks: Task[], preferredId: string, fallbackCol?: string): Task | undefined {
  return (
    tasks.find((t) => t.id === preferredId && !t.human) ??
    (fallbackCol ? tasks.find((t) => t.column === fallbackCol && !t.human && !t.parent) : undefined)
  );
}

await checkHealth();
const pid = await pickProject();
const board = await loadBoard(pid);
log("system", `Connected to ${BASE} · project="${pid}" · running ~20s busy multi-agent simulation`);

const tTodo1 = findTask(board.tasks, "AK-1", "todo");
const tTodo2 =
  board.tasks.find((t) => t.id === "AK-3" && !t.human) ??
  board.tasks.find((t) => t.column === "todo" && !t.human && t.id !== tTodo1?.id && !t.parent);
const tDoing1 = findTask(board.tasks, "AK-4", "doing");
const tDoing2 =
  board.tasks.find((t) => t.id === "AK-7" && !t.human) ??
  board.tasks.find((t) => t.column === "doing" && !t.human && t.id !== tDoing1?.id && !t.parent);

// Step 1 (0s): claude creates a new task
const createdOut = await callMcp(pid, "claude", "create_task", {
  title: "Build realtime agent telemetry bar",
  priority: "high",
  labels: board.labels.some((l) => l.name === "ui") ? ["ui"] : [],
  checklist: ["Hook SSE heartbeat metrics", "Animate active agent pills", "Verify dark theme contrast"],
});
const createdId = createdOut?.match(/[A-Z0-9]+-\d+/)?.[0];
log("claude", `created ${createdId ?? "task"} in Todo`);

await sleep(1800);

// Step 2 (~1.8s): codex starts AK-3 (Todo -> In Progress, 3/3 WIP)
if (tTodo2) {
  await callMcp(pid, "codex", "start_task", {
    id: tTodo2.id,
    note: "Checking SQLite WAL shutdown flush path",
  });
  log("codex", `moved ${tTodo2.id} Todo -> In Progress`);
}

await sleep(1800);

// Step 3 (~3.6s): gemini ticks checklist on AK-7
if (tDoing2) {
  const unchecked = tDoing2.checklist.find((c) => !c.done)?.text;
  await callMcp(pid, "gemini", "update_progress", {
    id: tDoing2.id,
    ...(unchecked ? { done: [unchecked] } : {}),
    note: "Added structured MCP error payload checks",
  });
  log("gemini", `progressed checklist on ${tDoing2.id}`);
}

await sleep(1800);

// Step 4 (~5.4s): claude ticks checklist on AK-4
if (tDoing1) {
  const unchecked = tDoing1.checklist.find((c) => !c.done)?.text;
  await callMcp(pid, "claude", "update_progress", {
    id: tDoing1.id,
    ...(unchecked ? { done: [unchecked] } : {}),
    note: "Activity feed items now slide in via GSAP",
  });
  log("claude", `progressed checklist on ${tDoing1.id}`);
}

await sleep(1800);

// Step 5 (~7.2s): codex finishes AK-7 (In Progress -> Review, frees WIP slot)
if (tDoing2) {
  await callMcp(pid, "codex", "finish_task", {
    id: tDoing2.id,
    summary: "MCP rate-limit guardrails implemented and covered by integration tests.",
  });
  log("codex", `moved ${tDoing2.id} In Progress -> Review`);
}

await sleep(1800);

// Step 6 (~9.0s): claude picks up the newly created task (Todo -> In Progress)
if (createdId) {
  await callMcp(pid, "claude", "start_task", {
    id: createdId,
    note: "Starting realtime telemetry bar work",
  });
  log("claude", `moved ${createdId} Todo -> In Progress`);
}

await sleep(1800);

// Step 7 (~10.8s): gemini reviews AK-4 with a comment
if (tDoing1) {
  await callMcp(pid, "gemini", "add_comment", {
    id: tDoing1.id,
    text: "Cross-column GSAP overlay flight stays 60fps under concurrent SSE bursts.",
  });
  log("gemini", `commented on ${tDoing1.id}`);
}

await sleep(1800);

// Step 8 (~12.6s): codex hands off AK-3 to gemini
if (tTodo2) {
  await callMcp(pid, "codex", "update_task", {
    id: tTodo2.id,
    assignee: "gemini",
  });
  log("codex", `handed off ${tTodo2.id} -> gemini`);
}

await sleep(1800);

// Step 9 (~14.4s): claude attaches a Markdown + Mermaid plan to the created task
if (createdId) {
  await callMcp(pid, "claude", "set_plan", {
    id: createdId,
    status: "awaiting",
    body: `# Telemetry Bar Plan

\`\`\`mermaid
flowchart LR
  SSE[SSE Event Stream] --> Metrics[Telemetry Aggregator]
  Metrics --> Pills[GSAP Agent Pills]
\`\`\`

- Track live active agent count cleanly.`,
  });
  log("claude", `attached Mermaid plan v1 on ${createdId}`);
}

await sleep(1800);

// Step 10 (~16.2s): claude completes checklist & moves created task to Review
if (createdId) {
  await callMcp(pid, "claude", "update_progress", {
    id: createdId,
    done: ["0", "1", "2"],
  });
  await sleep(900);
  await callMcp(pid, "claude", "finish_task", {
    id: createdId,
    summary: "Built realtime telemetry bar with GSAP pills and dark-theme verification.",
  });
  log("claude", `moved ${createdId} In Progress -> Review`);
}

await sleep(1800);

// Step 11 (~18.9s): gemini claims AK-1 (Todo -> In Progress)
if (tTodo1) {
  await callMcp(pid, "gemini", "start_task", {
    id: tTodo1.id,
    note: "Wiring J/K and 1-4 keyboard triage shortcuts",
  });
  log("gemini", `moved ${tTodo1.id} Todo -> In Progress`);
}

log("system", "Simulation complete!");
