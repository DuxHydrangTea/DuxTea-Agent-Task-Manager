import os from "node:os";
import path from "node:path";
import { configDir, defaultDatabasePath } from "../src/cli/main";
import { PRODUCT_NAME } from "../src/shared/brand";
import { ROLE_CLOSED, ROLE_DONE } from "../src/shared/constants";
import type { Check, Column } from "../src/shared/types";
import { TaskManagerDB } from "../src/store/db";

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

const VI_COLUMNS: Column[] = [
  { id: "closed", name: "Không thực hiện", color: "#7f848e", role: ROLE_CLOSED },
  { id: "todo", name: "Cần làm", color: "#61afef", role: "" },
  { id: "doing", name: "Đang làm", color: "#d19a66", wip: 3, role: "" },
  { id: "review", name: "Chờ duyệt", color: "#e5c07b", role: "" },
  { id: "done", name: "Hoàn thành", color: "#98c379", role: ROLE_DONE },
];

const args = process.argv.slice(2);
const reset = args.includes("--reset");
const dbPath = readFlag(args, "db") || defaultDatabasePath(configDir());
const me = currentUser();
const repoDir = path.resolve(import.meta.dir, "..");

const db = TaskManagerDB.open(dbPath, me);

try {
  if (reset) {
    const tmp = db.addProject("__seed_tmp__", "");
    for (const p of db.projects()) {
      if (p.id === "duxtea-agent-task-manager" || p.id === "atlas-api" || p.dir === repoDir) {
        db.removeProject(p.id);
      }
    }
    const cleanupTmp = () => {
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

  console.log(`Đã tạo dữ liệu mẫu trong cơ sở dữ liệu tại: ${dbPath}`);
  for (const p of db.projects()) {
    const c = db.project(p.id).counts();
    console.log(`- ${p.id} ("${p.name}"): ${c.open} đang mở / ${c.total} tổng`);
  }
} finally {
  db.close();
}

function seedAll(afterProjects?: () => void): void {
  db.migrateProductProject(repoDir);
  const mainProj = db.addProject(PRODUCT_NAME, repoDir);
  const sideProj = db.addProject("atlas-api", "");
  afterProjects?.();

  const main = db.project(mainProj.id);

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

  main.saveColumns(me, VI_COLUMNS);

  const stMain = main.board().settings;
  main.saveSettings(me, {
    ...stMain,
    board: PRODUCT_NAME,
    prefix: "AK",
  });

  main.saveLabels(me, [
    { name: "feature", color: "#61afef", tasks: 0 },
    { name: "bug", color: "#e06c75", tasks: 0 },
    { name: "perf", color: "#e5c07b", tasks: 0 },
    { name: "ui", color: "#c678dd", tasks: 0 },
    { name: "mcp", color: "#10a37f", tasks: 0 },
    { name: "docs", color: "#56b6c2", tasks: 0 },
  ]);

  if (main.counts().total === 0) {
    // AK-1 (Cần làm)
    main.createTask(me, "ui", {
      title: "Thêm phím tắt xử lý nhanh thẻ công việc",
      description: "Hỗ trợ `J/K` để di chuyển và `1-4` để chuyển cột nhanh trên thẻ đang chọn.",
      column: "todo",
      priority: "medium",
      labels: ["ui", "feature"],
      checklist: [
        "Ánh xạ tổ hợp phím trong App.tsx",
        "Hiển thị gợi ý phím tắt trong hộp tìm kiếm",
        "Bỏ qua phím tắt khi đang gõ trong ô nhập liệu",
      ],
    });

    // AK-2 (Cần làm, Chỉ người dùng)
    main.createTask(me, "ui", {
      title: "Phê duyệt checklist phát hành Q2 & khóa triển khai",
      description:
        "Bước phát hành nhạy cảm — đánh dấu **Chỉ người dùng** để các AI agent không thể tự nhận hoặc chỉnh sửa.",
      column: "todo",
      priority: "high",
      human: true,
      due: "2026-12-20",
      labels: ["docs"],
    });

    // AK-3 (Cần làm, lỗi khẩn cấp giao codex)
    main.createTask("codex", "mcp", {
      title: "Sửa lỗi flush SQLite WAL khi tắt server trên Windows",
      description: "Đảm bảo `db.close()` ghi sạch WAL frames khi nhấn Ctrl+C dừng `serve`.",
      column: "todo",
      priority: "urgent",
      assignee: "codex",
      labels: ["bug", "perf"],
      checklist: ["Kiểm tra hàm xử lý SIGINT", "Viết test kiểm tra đóng WAL an toàn"],
    });

    // AK-4 (Đang làm, thẻ cha có 2 thẻ con + checklist + bình luận)
    const t4 = main.createTask("claude", "mcp", {
      title: "Hiệu ứng GSAP Flip chuyển cột & chỉ báo agent trực tiếp",
      description:
        "Tạo chuyển động bay mượt giữa các cột qua SSE bằng `gsap/Flip` kèm pill màu agent và hiệu ứng hạ cánh.",
      column: "doing",
      priority: "high",
      assignee: "claude",
      labels: ["ui", "perf"],
      checklist: [
        "Đăng ký Flip plugin trong motion.ts",
        "Tính toán diff bảng & pill trạng thái agent",
        "Thêm hiệu ứng trượt cho luồng Hoạt động",
        "Kiểm tra tùy chọn prefers-reduced-motion",
      ],
    });
    main.updateTask("claude", "mcp", {
      id: t4.id,
      checklist: [
        { text: "Đăng ký Flip plugin trong motion.ts", done: true },
        { text: "Tính toán diff bảng & pill trạng thái agent", done: true },
        { text: "Thêm hiệu ứng trượt cho luồng Hoạt động", done: false },
        { text: "Kiểm tra tùy chọn prefers-reduced-motion", done: false },
      ] satisfies Check[],
    });
    main.addComment("claude", "mcp", {
      id: t4.id,
      text: "Đã đăng ký `Flip` dùng thuần `transform`/`autoAlpha` trên GPU và bỏ `transition: transform` xung đột trên `.card`.",
    });
    main.addComment("codex", "mcp", {
      id: t4.id,
      text: "Đã kiểm tra `diffBoardTasks` bỏ qua khi chuyển dự án và giới hạn tối đa 12 thẻ khi nhập hàng loạt.",
    });

    // AK-5 & AK-6 (Công việc con của AK-4)
    main.createTask("claude", "mcp", {
      title: "Đăng ký Flip plugin và diffBoardTasks",
      column: "done",
      priority: "medium",
      assignee: "claude",
      parent: t4.id,
      labels: ["perf"],
    });
    main.createTask("claude", "mcp", {
      title: "Thêm vòng pulse avatar & glow khi hạ cánh",
      column: "doing",
      priority: "medium",
      assignee: "claude",
      parent: t4.id,
      labels: ["ui"],
    });

    // AK-7 (Đang làm, gemini)
    const t7 = main.createTask("gemini", "mcp", {
      title: "Bảo vệ giới hạn gọi công cụ Streamable HTTP MCP",
      description: "Ngăn agent lặp vô tận khi gặp lỗi phân quyền từ MCP server.",
      column: "doing",
      priority: "medium",
      assignee: "gemini",
      labels: ["mcp", "feature"],
      checklist: [
        "Rà soát mô tả schema công cụ",
        "Ghi log lỗi phân quyền rõ ràng",
        "Bổ sung test tích hợp MCP",
      ],
    });
    main.updateTask("gemini", "mcp", {
      id: t7.id,
      checklist: [
        { text: "Rà soát mô tả schema công cụ", done: true },
        { text: "Ghi log lỗi phân quyền rõ ràng", done: false },
        { text: "Bổ sung test tích hợp MCP", done: false },
      ] satisfies Check[],
    });
    main.addComment("gemini", "mcp", {
      id: t7.id,
      text: "Đã xác nhận MCP HTTP handler trả hướng dẫn rõ ràng thay vì kích hoạt retry liên tục.",
    });

    // AK-8 (Chờ duyệt, có Kế hoạch triển khai + Mermaid + bình luận neo đoạn)
    const planBody = `# Kiến trúc đồng bộ kế hoạch 2 chiều

## Tổng quan
Giữ kế hoạch triển khai trong SQLite đồng bộ với thư mục tệp \`.duxtea-agent-task-manager/plans/\` để con người có thể duyệt ngay trên giao diện web hoặc xem trực tiếp trong Git diff.

## Luồng dữ liệu

\`\`\`mermaid
flowchart LR
  Agent[AI Agent MCP] -->|set_plan| DB[(SQLite tasks.db)]
  DB -->|SSE event| UI[Giao diện Kế hoạch]
  DB -->|reconcile| FS[.duxtea-agent-task-manager/plans/*.md]
  UI -->|duyệt / góp ý| DB
  FS -->|refreshPlans khi đọc| DB
\`\`\`

## Nguyên tắc an toàn
- Chặn đường dẫn vượt thư mục gốc (path traversal) và symlink trỏ ra ngoài dự án.
- Lưu đầy đủ lịch sử phiên bản khi sửa kế hoạch; bắt buộc người dùng duyệt trước khi triển khai.`;

    const t8 = main.createTask("claude", "mcp", {
      title: "Đồng bộ kế hoạch 2 chiều kèm bình luận theo đoạn",
      description: "Đồng bộ kế hoạch Markdown & HTML kèm bình luận neo chính xác vào từng đoạn trích.",
      column: "review",
      priority: "high",
      assignee: "claude",
      link: "https://github.com/DuxHydrangTea/DuxTea-Agent-Task-Manager",
      labels: ["feature", "mcp"],
      checklist: [
        "Triển khai bộ xuất .duxtea-agent-task-manager/plans",
        "Hỗ trợ bình luận neo quote/section",
        "Viết test chống path traversal & kiểm tra phiên bản cũ",
      ],
    });
    main.updateTask(me, "ui", {
      id: t8.id,
      checklist: [
        { text: "Triển khai bộ xuất .duxtea-agent-task-manager/plans", done: true },
        { text: "Hỗ trợ bình luận neo quote/section", done: true },
        { text: "Viết test chống path traversal & kiểm tra phiên bản cũ", done: true },
      ],
    });
    main.setPlan("claude", "mcp", {
      id: t8.id,
      body: planBody,
      status: "awaiting",
    });
    main.addComment(me, "ui", {
      id: t8.id,
      text: "Sơ đồ rất rõ — kiểm tra thêm trường hợp dọn symlink trên Windows nhé.",
      anchor: {
        quote: "Chặn đường dẫn vượt thư mục gốc (path traversal) và symlink trỏ ra ngoài dự án.",
        section: "Nguyên tắc an toàn",
        planVersion: 1,
      },
    });

    // AK-9 (Hoàn thành)
    const t9 = main.createTask("codex", "mcp", {
      title: "Đóng gói offline Markdown, Mermaid & Highlight.js",
      description: "Bundle sẵn marked, DOMPurify, Mermaid và highlight.js cục bộ, không gọi CDN ngoài.",
      column: "done",
      priority: "medium",
      assignee: "codex",
      labels: ["ui", "perf"],
      checklist: ["Bundle mermaid offline", "Làm sạch HTML bằng DOMPurify"],
    });
    main.updateTask(me, "ui", {
      id: t9.id,
      checklist: [
        { text: "Bundle mermaid offline", done: true },
        { text: "Làm sạch HTML bằng DOMPurify", done: true },
      ],
    });
    main.setPlan("codex", "mcp", {
      id: t9.id,
      body: "# Tài nguyên Offline\n\nToàn bộ thư viện render Markdown & Mermaid đã được bundle sẵn trong Vite.",
      status: "awaiting",
    });
    main.setPlan(me, "ui", { id: t9.id, status: "approved", version: 1 });
    main.setPlan("codex", "mcp", { id: t9.id, status: "implemented" });

    // AK-10 (Hoàn thành)
    main.createTask(me, "ui", {
      title: "Đóng gói file thực thi đơn Bun nhúng sẵn frontend",
      description: "Biên dịch CLI, backend HTTP/SSE, MCP server và giao diện SolidJS vào một file `bin/duxtea-agent-task-manager.exe`.",
      column: "done",
      priority: "high",
      assignee: "claude",
      labels: ["feature"],
    });
  }

  // Dự án thứ 2 (atlas-api) để test chuyển dự án và Ctrl+K tìm kiếm chéo
  const side = db.project(sideProj.id);
  side.saveColumns(me, VI_COLUMNS);
  const stSide = side.board().settings;
  side.saveSettings(me, {
    ...stSide,
    board: "atlas-api",
    prefix: "AT",
  });

  if (side.counts().total === 0) {
    side.createTask(me, "ui", {
      title: "Xây dựng API xoay vòng khóa JWT tự động",
      column: "todo",
      priority: "high",
      assignee: "codex",
      labels: ["feature"],
    });
    side.createTask("claude", "mcp", {
      title: "Tối ưu thời gian khởi tạo pool kết nối Postgres",
      column: "doing",
      priority: "urgent",
      assignee: "claude",
      labels: ["chore"],
    });
    side.createTask(me, "ui", {
      title: "Viết tài liệu OpenAPI cho payload webhook",
      column: "review",
      priority: "medium",
      assignee: "gemini",
      labels: ["docs"],
    });
    side.createTask(me, "ui", {
      title: "Thiết lập kiểm thử tự động trên môi trường staging",
      column: "done",
      priority: "low",
      labels: ["chore"],
    });
  }
}
