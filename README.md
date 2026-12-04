# DuxTea

Bảng Kanban cục bộ chạy trên Bun dành cho cả con người và các AI coding agent (Antigravity, Claude Code, Codex, OpenCode...), tích hợp sẵn giao diện web real-time (SSE) và **MCP Server** (Streamable HTTP).

## Tính năng chính

- **Quản lý công việc trực quan**: Kéo thả thẻ theo cột (`Không thực hiện`, `Cần làm`, `Đang làm`, `Chờ duyệt`, `Hoàn thành`), lọc theo nhãn/người phụ trách, tìm kiếm nhanh (`Ctrl+K` / `/`).
- **Tích hợp AI Agent qua MCP**: Hỗ trợ chuẩn Streamable HTTP (`/mcp?agent=<tên>&project=<id>`) với 21 tools (`get_board`, `next_task`, `start_task`, `update_progress`, `finish_task`, `create_task`, `set_plan`, ...).
- **Đồng bộ real-time**: Cập nhật trực tiếp qua Server-Sent Events (SSE) khi agent hoặc thành viên thao tác trên bảng.
- **Quản lý Plan & Mermaid**: Hỗ trợ đính kèm kế hoạch Markdown/HTML, bình luận theo đoạn và kiểm tra sơ đồ Mermaid.
- **Đóng gói gọn nhẹ**: Lưu trữ cục bộ bằng SQLite (`kanban.db`), có thể build thành file thực thi đơn (`bin/agent-kanban.exe`).

## Yêu cầu & Cài đặt

- [Bun](https://bun.sh/) (v1.4+)

```bash
bun install
```

## Cách chạy

### 1. Chạy môi trường phát triển (Server + Web)

```bash
# Chạy đồng thời server và Vite dev server
bun run dev

# Hoặc chạy riêng từng phần
bun run dev:server   # Backend + MCP server tại http://127.0.0.1:7777
bun run dev:web      # Frontend Vite dev server
```

### 2. Build sản phẩm

```bash
bun run build:web    # Build giao diện web vào dist/
bun run build:bin    # Build file thực thi đơn vào bin/
```

### 3. Kiểm tra & Test

```bash
bun run typecheck    # Kiểm tra TypeScript
bun test             # Chạy toàn bộ unit test
```

## Tích hợp MCP vào dự án / Workspace

Khi server đang chạy tại `http://127.0.0.1:7777`, endpoint MCP sẽ có dạng:

```text
http://127.0.0.1:7777/mcp?agent=<ten-agent>&project=<project-id>
```

### Tích hợp vào Antigravity (Workspace Plugin)

Tạo cấu hình plugin trong `.agents/plugins/agent-kanban/mcp_config.json`:

```json
{
  "mcpServers": {
    "board": {
      "serverUrl": "http://127.0.0.1:7777/mcp?agent=gemini&project=agent-kanban-bun"
    }
  }
}
```

Sau đó kiểm tra bằng CLI:

```bash
agy plugin validate .agents/plugins/agent-kanban
```

### Quy trình làm việc chuẩn của AI Agent

1. `next_task` — lấy công việc ưu tiên tiếp theo.
2. `start_task` — nhận việc và chuyển thẻ sang **Đang làm**.
3. `update_progress` — tick checklist và ghi chú tiến độ.
4. `finish_task` — tổng kết kết quả và tự động chuyển thẻ sang **Chờ duyệt**.
