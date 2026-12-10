<p align="center"><img src="src/web/public/logo.svg" alt="" width="76" height="76"></p>

<h1 align="center">DuxTea-Agent-Task-Manager</h1>

<p align="center">Bảng công việc cục bộ cho nhóm phát triển và AI coding agent.</p>

<p align="center">
  <a href="#bắt-đầu">Bắt đầu</a> ·
  <a href="#kết-nối-mcp">Kết nối MCP</a> ·
  <a href="#phát-triển-và-đóng-gói">Phát triển và đóng gói</a>
</p>

DuxTea cho phép nhóm kéo thả và duyệt task trên giao diện web trong khi agent nhận việc, ghi tiến độ và bàn giao qua MCP. Thay đổi từ hai phía xuất hiện ngay trên bảng qua Server-Sent Events (SSE). Dữ liệu được lưu cục bộ trong SQLite.

<p align="center">
  <img src="docs/images/board-light.png" alt="Bảng Kanban DuxTea ở giao diện sáng" width="100%">
</p>

<details>
<summary>Xem thêm ảnh giao diện tối, chi tiết công việc và trình xem kế hoạch Mermaid</summary>

| Giao diện tối (*Carbon Printshop*) | Chi tiết công việc & Checklist |
| --- | --- |
| ![Bảng Kanban giao diện tối](docs/images/board-dark.png) | ![Chi tiết công việc và checklist](docs/images/task-detail-plan.png) |

| Trình xem kế hoạch Markdown & sơ đồ Mermaid |
| --- |
| ![Trình xem kế hoạch Mermaid](docs/images/plans-view.png) |

</details>

## Bắt đầu

Từ thư mục repo, dùng [Bun](https://bun.sh/) 1.4 trở lên để cài dependency và chạy ứng dụng.

```bash
bun install
bun run dev
```

| Thành phần | Địa chỉ mặc định |
| --- | --- |
| Giao diện web (Vite) | [127.0.0.1:5173](http://127.0.0.1:5173) |
| Backend và MCP | [127.0.0.1:7777](http://127.0.0.1:7777) |

### Nâng cấp từ bản cũ

Dừng bản đang chạy trước khi khởi động bản mới. Nếu thư mục cấu hình cũ vẫn chứa cơ sở dữ liệu, ứng dụng mở lại tệp đó và cập nhật định danh bảng của repo này trong SQLite. Các task, bình luận, kế hoạch, worktree đã tạo và quyền Code Mode được giữ lại. URL cũ của bảng vẫn mở được.

Dùng `DUXTEA_AGENT_TASK_MANAGER_CONFIG_PATH` để chọn thư mục cấu hình và `DUXTEA_AGENT_TASK_MANAGER_DB` để chọn tệp SQLite. Đối với cài đặt mới, tệp mặc định là `duxtea-agent-task-manager.db`. Không di chuyển checkout khi còn worktree đang hoạt động.

## Dùng bảng công việc

| Nhu cầu | Cách thực hiện |
| --- | --- |
| Theo dõi tiến độ | Kéo thả thẻ qua **Cần làm**, **Đang làm** và **Chờ duyệt**. Khi bật merge vào nhánh gốc, task còn nhánh cần merge sẽ qua **Chờ Gộp** trước khi **Hoàn thành**. Dùng **Không thực hiện** để đóng việc đã bỏ. |
| Tìm task | Lọc theo nhãn hoặc người phụ trách. Mở tìm kiếm nhanh bằng `Ctrl+K` hoặc `/`. |
| Duyệt kế hoạch | Đính kèm kế hoạch Markdown hoặc HTML, bình luận theo đoạn và kiểm tra sơ đồ Mermaid. |
| Làm việc song song | Bật **Dùng Git Worktree riêng cho mỗi task** trong Cài đặt. Agent nhận đường dẫn worktree khi gọi `start_task`. Tùy chọn này cần một repo Git. |
| Push nhánh gốc | Bấm **Sync main** hoặc **Sync {nhánh gốc}** trên thanh đầu bảng. Kiểm tra remote, nhánh đích và các commit trong hộp xác nhận trước khi push. |

## Chat AI theo dự án

Mở **Chat AI** trên bảng để trao đổi với DeepSeek về việc cần làm. Ví dụ, gửi “Tạo task thêm bộ lọc người phụ trách. Người dùng cần chọn một người hoặc xem các task chưa giao.” Đọc mô tả, tiêu chí hoàn thành và checklist trong đề xuất, rồi bấm **Duyệt đề xuất và tạo task** để đưa thẻ vào **Cần làm**. Bấm liên kết trong chat để mở thẻ.

Lịch sử chat được lưu theo từng dự án trong SQLite. Chat gửi yêu cầu và ngữ cảnh gần đây tới endpoint LLM đã cấu hình ở backend.

## Chạy agent trên task

Bấm **Chạy agent** trong chi tiết task để DuxTea dùng DeepSeek. Đặt các biến sau trong môi trường backend hoặc file .env dùng khi khởi động DuxTea.

~~~dotenv
LLM_ENDPOINT=https://api.deepseek.com
LLM_APIKEY=
LLM_MODEL_ID=deepseek-flash
~~~

Agent dùng mô tả, checklist và bình luận trên thẻ để làm việc trong Git worktree của task. DuxTea gửi thông tin task và các đoạn mã agent đọc tới endpoint đã cấu hình. Mở **Chi tiết phiên agent** ngay trong thẻ để theo dõi phản hồi, các lần gọi công cụ, lệnh kiểm thử và đầu ra khi chúng xuất hiện. Nhật ký của phiên gần nhất được giữ trong bộ nhớ backend với dung lượng giới hạn.

Ví dụ mô tả task bằng tiếng Việt cho người mới:

~~~text
Hiện trạng: Trong giao diện tối, nút Hủy có chữ xám đậm trên nền tối nên rất khó đọc.
Cách tái hiện: Mở Cài đặt → Giao diện, chọn giao diện tối, rồi mở hộp thoại xóa task.
Tiêu chí hoàn thành: Chữ trên nút Hủy đạt độ tương phản tối thiểu 4.5:1 trong giao diện tối, không đổi màu ở giao diện sáng, và kiểm thử của repo vẫn đạt.
~~~

Agent chạy script test trong package.json hoặc Bun test đối với repo có file khóa Bun. Bộ kiểm thử chạy trong Podman với mạng tắt và bản sao mã nguồn tạm. Khởi động Podman và chuẩn bị image cục bộ trước khi chạy. Image mặc định là **docker.io/oven/bun:1.4.0-alpine**. Đặt **DUXTEA_AGENT_TEST_IMAGE** để dùng image Bun có phụ thuộc phù hợp được cài sẵn trong **/opt/duxtea/node_modules**.

Để kiểm thử chính repo DuxTea, tạo image chứa Git và phụ thuộc đã khóa rồi đặt **DUXTEA_AGENT_TEST_IMAGE=localhost/duxtea-agent-test:local** trong môi trường backend.

~~~powershell
podman build --ignorefile scripts/agent-test.ignore -f scripts/agent-test.Containerfile -t localhost/duxtea-agent-test:local .
~~~

Khi bản mã cuối có thay đổi và test đạt, task chuyển sang **Chờ duyệt**. Nếu test đạt mà mã giữ nguyên, agent ghi kết quả xác minh trên thẻ để bạn quyết định. Dùng **Dừng** để hủy phiên hoặc **Tiếp tục** để làm việc trên worktree hiện có. Mặc định phiên có ngân sách 256 lượt gọi công cụ. Đặt **DUXTEA_AGENT_MAX_TOOL_CALLS** để đổi ngân sách hoặc **DUXTEA_AGENT_MAX_MINUTES** để bật thời hạn tổng.

## Kết nối MCP

DuxTea dùng **Streamable HTTP** (không cần stdio wrapper). Giữ backend chạy (`bun run dev`), lấy `<project-id>` hiển thị ở dòng `project` trong terminal (ví dụ `duxtea-agent-task-manager`), rồi thay `<ten-agent>` bằng tên thành viên agent trên bảng.

```text
http://127.0.0.1:7777/mcp?agent=<ten-agent>&project=<project-id>
```

> [!TIP]
> Với **Code Mode**, agent dùng JavaScript trong sandbox QuickJS để lọc dữ liệu hoặc soạn đề xuất trong một lượt chạy thay vì gọi nhiều tool lẻ. Bật theo từng dự án ở **Cài đặt → Code Mode** và kết nối tới `http://127.0.0.1:7777/mcp/code` kèm Bearer token. Xem chi tiết tại [Hướng dẫn kết nối và chuyển đổi Code Mode](docs/code-mode.md).

### Codex

Repo đã có cấu hình mẫu trong [`.codex/config.toml`](.codex/config.toml). Mở workspace này trong Codex, hoặc thêm đoạn sau vào `.codex/config.toml` của dự án cần dùng:

```toml
[mcp_servers.board]
url = "http://127.0.0.1:7777/mcp?agent=codex&project=duxtea-agent-task-manager"
```

Nếu dùng **Code Mode** trên Codex, đặt token vào biến môi trường `DUXTEA_CODE_TOKEN` và cấu hình:

```toml
[mcp_servers.duxtea_code]
url = "http://127.0.0.1:7777/mcp/code"
bearer_token_env_var = "DUXTEA_CODE_TOKEN"
```

Chạy `codex mcp get board` từ workspace để kiểm tra cấu hình. Mở phiên chat mới sau khi thay đổi cấu hình MCP.

### Antigravity

Workspace plugin đọc cấu hình từ [`mcp_config.json`](.agents/plugins/duxtea-agent-task-manager/mcp_config.json):

```json
{
  "mcpServers": {
    "board": {
      "serverUrl": "http://127.0.0.1:7777/mcp?agent=gemini&project=duxtea-agent-task-manager"
    }
  }
}
```

Nếu dùng Antigravity CLI, kiểm tra plugin từ thư mục repo:

```bash
agy plugin validate .agents/plugins/duxtea-agent-task-manager
```

### Claude Code

Thêm nhanh server MCP cho workspace bằng CLI của Claude Code:

```bash
claude mcp add --transport http board "http://127.0.0.1:7777/mcp?agent=claude&project=duxtea-agent-task-manager"
```

Hoặc tạo file `.mcp.json` ở thư mục gốc repo để dùng chung cho cả nhóm:

```json
{
  "mcpServers": {
    "board": {
      "type": "http",
      "url": "http://127.0.0.1:7777/mcp?agent=claude&project=duxtea-agent-task-manager"
    }
  }
}
```

Nếu dùng **Code Mode** với Claude Code, thêm header `Authorization`:

```json
{
  "mcpServers": {
    "duxtea_code": {
      "type": "http",
      "url": "http://127.0.0.1:7777/mcp/code",
      "headers": {
        "Authorization": "Bearer ${DUXTEA_CODE_TOKEN}"
      }
    }
  }
}
```

### Cursor, Windsurf và các harness MCP khác

Với các client hỗ trợ MCP Streamable HTTP (như Cursor `.cursor/mcp.json`, Windsurf, v.v.), khai báo endpoint dạng `url`:

```json
{
  "mcpServers": {
    "board": {
      "url": "http://127.0.0.1:7777/mcp?agent=cursor&project=duxtea-agent-task-manager"
    }
  }
}
```

### Luồng làm việc của agent

1. Đồng bộ skill hướng dẫn (tùy chọn): chạy `bun src/cli/main.ts skill sync` để cài hướng dẫn nhận việc và lập kế hoạch cho agent.
2. Gọi `get_board` để xem các cột, thành viên và quyền trên bảng.
3. Gọi `next_task` (hoặc `my_tasks`) để tìm việc ưu tiên rồi gọi `start_task` để nhận việc. Khi MCP trả đường dẫn Git worktree, sửa code và chạy test trong thư mục đó.
4. Gọi `set_plan` nếu cần trình bày kế hoạch triển khai để người dùng duyệt.
5. Gọi `update_progress` để đánh dấu checklist và ghi chú tiến độ.
6. Gọi `finish_task` với tóm tắt thay đổi và kết quả kiểm thử để chuyển task sang **Chờ duyệt**.

## Phát triển và đóng gói

| Lệnh | Kết quả |
| --- | --- |
| `bun run dev:server` | Chạy riêng backend và MCP. |
| `bun run dev:web` | Chạy riêng giao diện Vite. Backend cần chạy để dùng API. |
| `bun run typecheck` | Kiểm tra kiểu TypeScript. |
| `bun test` | Chạy bộ kiểm thử. |
| `bun run build:web` | Build giao diện vào `dist/`. |
| `bun run build:bin` | Tạo file thực thi có giao diện nhúng tại `bin/duxtea-agent-task-manager` (`bin/duxtea-agent-task-manager.exe` trên Windows). |

`bun src/cli/main.ts skill sync` cài hướng dẫn công việc và lập kế hoạch đi kèm dự án. Dùng `--url` để chọn một nguồn khác.
