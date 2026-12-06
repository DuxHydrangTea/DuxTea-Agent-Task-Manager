import type { Board, ProjectSummary, Task } from "../src/shared/types";

const BASE = (process.env.DUXTEA_AGENT_TASK_MANAGER_URL || "http://127.0.0.1:7777").replace(/\/+$/, "");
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
    console.error(`Không kết nối được server tại ${BASE}/api/health (${(err as Error).message}).`);
    console.error("Hãy chạy server trước: .\\bin\\duxtea-agent-task-manager.exe serve (hoặc bun run dev)");
    process.exit(1);
  }
}

async function pickProject(): Promise<string> {
  const res = await fetch(`${BASE}/api/projects`);
  const data = (await res.json()) as { projects?: ProjectSummary[] };
  const projects = data.projects ?? [];
  if (projects.length === 0) {
    throw new Error("Chưa có dự án nào. Hãy chạy `bun run seed:demo --reset` trước.");
  }
  const preferred = projects.find((p) => p.id === "duxtea-agent-task-manager") ?? projects[0];
  return preferred.id;
}

async function loadBoard(pid: string): Promise<Board> {
  const res = await fetch(`${BASE}/api/p/${encodeURIComponent(pid)}/board`);
  if (!res.ok) throw new Error(`GET board lỗi: ${res.status}`);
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
      log(agent, `cảnh báo (${name}): ${json.error?.message || text}`);
      return null;
    }
    return text;
  } catch (err) {
    log(agent, `cảnh báo (${name}): ${(err as Error).message}`);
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
log("system", `Đã kết nối ${BASE} · dự án="${pid}" · bắt đầu giả lập đa agent ~20 giây`);

const tTodo1 = findTask(board.tasks, "AK-1", "todo");
const tTodo2 =
  board.tasks.find((t) => t.id === "AK-3" && !t.human) ??
  board.tasks.find((t) => t.column === "todo" && !t.human && t.id !== tTodo1?.id && !t.parent);
const tDoing1 = findTask(board.tasks, "AK-4", "doing");
const tDoing2 =
  board.tasks.find((t) => t.id === "AK-7" && !t.human) ??
  board.tasks.find((t) => t.column === "doing" && !t.human && t.id !== tDoing1?.id && !t.parent);

// Bước 1 (0s): claude tạo công việc mới
const createdOut = await callMcp(pid, "claude", "create_task", {
  title: "Xây dựng thanh đo nhịp hoạt động agent realtime",
  priority: "high",
  labels: board.labels.some((l) => l.name === "ui") ? ["ui"] : [],
  checklist: [
    "Lấy chỉ số nhịp heartbeat từ SSE",
    "Tạo hiệu ứng pill cho agent đang chạy",
    "Kiểm tra độ tương phản trên giao diện tối",
  ],
});
const createdId = createdOut?.match(/[A-Z0-9]+-\d+/)?.[0];
log("claude", `đã tạo ${createdId ?? "thẻ mới"} trong Cần làm`);

await sleep(1800);

// Bước 2 (~1.8s): codex nhận AK-3 (Cần làm -> Đang làm)
if (tTodo2) {
  await callMcp(pid, "codex", "start_task", {
    id: tTodo2.id,
    note: "Đang kiểm tra luồng flush SQLite WAL khi tắt server trên Windows",
  });
  log("codex", `chuyển ${tTodo2.id}: Cần làm -> Đang làm`);
}

await sleep(1800);

// Bước 3 (~3.6s): gemini tick checklist trên AK-7
if (tDoing2) {
  const unchecked = tDoing2.checklist.find((c) => !c.done)?.text;
  await callMcp(pid, "gemini", "update_progress", {
    id: tDoing2.id,
    ...(unchecked ? { done: [unchecked] } : {}),
    note: "Đã bổ sung kiểm tra cấu trúc lỗi phân quyền MCP",
  });
  log("gemini", `đã cập nhật checklist trên ${tDoing2.id}`);
}

await sleep(1800);

// Bước 4 (~5.4s): claude tick checklist trên AK-4
if (tDoing1) {
  const unchecked = tDoing1.checklist.find((c) => !c.done)?.text;
  await callMcp(pid, "claude", "update_progress", {
    id: tDoing1.id,
    ...(unchecked ? { done: [unchecked] } : {}),
    note: "Các mục trong luồng Hoạt động đã trượt vào mượt mà bằng GSAP",
  });
  log("claude", `đã cập nhật checklist trên ${tDoing1.id}`);
}

await sleep(1800);

// Bước 5 (~7.2s): codex hoàn tất AK-7 (Đang làm -> Chờ duyệt)
if (tDoing2) {
  await callMcp(pid, "codex", "finish_task", {
    id: tDoing2.id,
    summary: "Đã hoàn thiện cơ chế giới hạn gọi công cụ MCP và bổ sung test tích hợp.",
  });
  log("codex", `chuyển ${tDoing2.id}: Đang làm -> Chờ duyệt`);
}

await sleep(1800);

// Bước 6 (~9.0s): claude bắt đầu thẻ vừa tạo (Cần làm -> Đang làm)
if (createdId) {
  await callMcp(pid, "claude", "start_task", {
    id: createdId,
    note: "Bắt đầu triển khai thanh đo nhịp hoạt động agent",
  });
  log("claude", `chuyển ${createdId}: Cần làm -> Đang làm`);
}

await sleep(1800);

// Bước 7 (~10.8s): gemini bình luận góp ý trên AK-4
if (tDoing1) {
  await callMcp(pid, "gemini", "add_comment", {
    id: tDoing1.id,
    text: "Chuyển động bay qua cột bằng GSAP giữ ổn định 60fps ngay cả khi SSE dồn nhiều sự kiện.",
  });
  log("gemini", `đã bình luận trên ${tDoing1.id}`);
}

await sleep(1800);

// Bước 8 (~12.6s): codex bàn giao AK-3 sang gemini
if (tTodo2) {
  await callMcp(pid, "codex", "update_task", {
    id: tTodo2.id,
    assignee: "gemini",
  });
  log("codex", `bàn giao ${tTodo2.id} -> gemini`);
}

await sleep(1800);

// Bước 9 (~14.4s): claude đính kèm kế hoạch Mermaid cho thẻ mới
if (createdId) {
  await callMcp(pid, "claude", "set_plan", {
    id: createdId,
    status: "awaiting",
    body: `# Kế hoạch thanh đo nhịp Agent

\`\`\`mermaid
flowchart LR
  SSE[Luồng sự kiện SSE] --> Metrics[Bộ gom chỉ số]
  Metrics --> Pills[Pill trạng thái GSAP]
\`\`\`

- Theo dõi số lượng agent đang hoạt động theo thời gian thực.`,
  });
  log("claude", `đã gắn kế hoạch Mermaid v1 cho ${createdId}`);
}

await sleep(1800);

// Bước 10 (~16.2s): claude đánh dấu hết checklist và chuyển sang Chờ duyệt
if (createdId) {
  await callMcp(pid, "claude", "update_progress", {
    id: createdId,
    done: ["0", "1", "2"],
  });
  await sleep(900);
  await callMcp(pid, "claude", "finish_task", {
    id: createdId,
    summary: "Đã hoàn thiện thanh đo nhịp agent kèm pill GSAP và kiểm tra dark mode.",
  });
  log("claude", `chuyển ${createdId}: Đang làm -> Chờ duyệt`);
}

await sleep(1800);

// Bước 11 (~18.9s): gemini nhận AK-1 (Cần làm -> Đang làm)
if (tTodo1) {
  await callMcp(pid, "gemini", "start_task", {
    id: tTodo1.id,
    note: "Đang gắn phím tắt J/K và 1-4 để phân loại nhanh công việc",
  });
  log("gemini", `chuyển ${tTodo1.id}: Cần làm -> Đang làm`);
}

log("system", "Hoàn tất giả lập!");
