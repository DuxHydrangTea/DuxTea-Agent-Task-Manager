# Code Mode cho DuxTea

Code Mode chạy JavaScript trong QuickJS WASM. Script gọi các hàm quản lý công việc đã được cấp quyền và trả kết quả JSON. Tích hợp sử dụng endpoint MCP Streamable HTTP riêng hoặc API HTTP của dự án.

## Bật thử trên một project

1. Chạy hoặc khởi động lại backend DuxTea. Dùng mã tại dòng `code mode pairing` trong terminal để ghép nối tại **Cài đặt → Code Mode**.
2. Bật Code Mode và chạy **Kiểm tra runner**. Chọn agent đã có trong danh sách thành viên, chọn quyền cần dùng rồi cấp token. Token UI có hạn một giờ và chỉ hiện khi phát hành. Phiên điều phối ở trong bộ nhớ của trang. Nếu mất phiên, khởi động lại backend để tạo mã ghép nối mới.
3. Cấu hình client dùng endpoint `http://127.0.0.1:7777/mcp/code` và Bearer token. Token xác định project và agent. Với Codex, đặt token trong biến môi trường của tiến trình Codex rồi thêm cấu hình vào workspace.

```toml
[mcp_servers.duxtea_code]
url = "http://127.0.0.1:7777/mcp/code"
bearer_token_env_var = "DUXTEA_CODE_TOKEN"
```

4. Mở phiên agent mới. Dùng `list_capabilities` để tra JSON Schema và `run_code` với `sdkVersion: "1"`. Kiểm tra một lượt chỉ đọc trước khi cấp thêm quyền soạn đề xuất hoặc lệnh vòng đời.

## Viết script và duyệt đề xuất

Payload của `run_code` có dạng sau. Tạo UUID mới cho mỗi tác vụ logic và giữ UUID đó khi thử lại cùng payload.

```json
{
  "requestId": "8db85d38-76b9-4d95-9ce1-70ccf80f0c6a",
  "sdkVersion": "1",
  "mode": "read",
  "code": "async () => { const page = await duxtea.tasks.list({ limit: 10 }); return page.items.map(({ id, title }) => ({ id, title })); }"
}
```

- Với `mode: "read"`, script chỉ có các hàm đọc. Danh sách phân trang theo `offset`, `limit` và `nextOffset`.
- Với `mode: "draft"`, script có thêm `duxtea.draft.*` nếu token có quyền tương ứng. `proposalId` trong kết quả dẫn tới đề xuất trong Cài đặt. Người điều phối kiểm tra dữ liệu trước và sau rồi **Duyệt và áp dụng** hoặc **Từ chối**. Đề xuất hết hạn sau 10 phút. Tạo và di chuyển task trong draft áp dụng cho cột kế hoạch hoặc chờ làm. Task đang thực thi có luồng vòng đời riêng.
- Với quyền `lifecycle`, gọi tool `task_lifecycle` với đối số `command`. Tra schema cho `start`, `prepareHandoff`, `resume` và `finish`. Giữ mã phiên bàn giao ở client và gửi qua đối số lệnh. Người điều phối xác nhận bàn giao trên bảng trước khi người nhận tiếp tục.
- API HTTP tương ứng có tiền tố `/api/p/<project-id>/code-mode`. Dùng `GET /capabilities`, `POST /runs`, `GET /runs/<runId>`, `POST /runs/<runId>/cancel` và `POST /lifecycle` với header `Authorization: Bearer <token>`. Khi hai runner đang bận, server có thể xếp tối đa hai lượt vào hàng chờ và trả `runId` ngay.

## Chuyển đổi và quay lại

Trong giai đoạn thử có thể dùng cả hai endpoint. Khi các agent đã chuyển sang endpoint mới, bật **Chỉ dùng Code Mode cho agent** để tắt endpoint MCP cũ cho project đó. Tắt lựa chọn này để dùng lại endpoint cũ. Các task, checklist, lịch sử và trạng thái bàn giao vẫn dùng cơ sở dữ liệu SQLite của dự án.

Khi ngừng thử nghiệm, tắt Code Mode ở project và thu hồi các token đã cấp. Dữ liệu audit của Code Mode có thể xem trong phần Cài đặt. Khi giao diện báo chưa đồng bộ tệp sau khi duyệt, dùng **Thử đồng bộ lại**. Thao tác áp dụng trên bảng đã được ghi trước bước đồng bộ.

## Xác minh

```sh
bun run typecheck
bun test
bun run test:code-mode:browser
bun run build:bin
bun run scripts/test-code-mode-bin.ts
bun run scripts/benchmark-code-mode.ts
```

Bài kiểm thử trình duyệt dùng Chrome hoặc Edge. Có thể đặt `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` để chỉ định binary Chromium.

Trên Windows với Bun 1.4.0, benchmark trả về cùng 24 task Chờ merge theo đúng thứ tự. MCP cũ dùng một tool call và trả 1.501 byte JSON. Code Mode dùng một tool call với ba lời gọi broker phân trang và trả 746 byte JSON. Phép đo tính cả phần text và structured content trong kết quả tool.

Đọc [spec Code Mode](code-mode-spec.md) để xem mô hình thực thi, quyền truy cập và phạm vi kiểm thử.
