# Đặc tả Code Mode cho DuxTea

**Trạng thái** · Đề xuất triển khai

## 1. Mục tiêu

Code Mode là giao diện chính để agent làm việc với DuxTea. Agent viết JavaScript để đọc, lọc, tổng hợp và phối hợp các thao tác quản lý công việc trong một lượt. Runtime trả JSON có cấu trúc cho model. Các quy tắc của dự án như quyền agent, worktree, phiên bàn giao, lịch sử và SSE tiếp tục do DuxTea quản lý.

Hiện DuxTea dùng Bun và công bố các tool riêng lẻ qua `/mcp`. Thiết kế đề xuất dùng **một dịch vụ Code Mode** với API HTTP cục bộ và một adapter MCP nhỏ cho Codex cùng các client tương thích. Hai cách kết nối dùng chung chức năng, quyền và kết quả. Code Mode là cách agent làm việc với các chức năng của DuxTea. [Anthropic — Code execution with MCP](https://www.anthropic.com/research/code-execution-with-mcp) · [Cloudflare — Use MCP tools with Code Mode](https://developers.cloudflare.com/agents/tools/codemode/mcp/)

| Nhu cầu | Kết quả |
| --- | --- |
| Tóm tắt cột **Chờ merge** | Một script trả tổng số và vài task chờ lâu nhất. |
| Kiểm tra tiến độ | Một script kết hợp task, checklist, kế hoạch và hoạt động rồi trả các điểm cần chú ý. |
| Cập nhật nhiều task | Agent tạo bản xem trước. Người điều phối duyệt danh sách thay đổi và DuxTea áp dụng cả gói trong một giao dịch. |
| Nhận lại task được bàn giao | Agent gọi lệnh vòng đời. DuxTea xác minh worktree và quyền phiên theo workflow hiện hành. |

## 2. Kiến trúc

```mermaid
flowchart LR
    Agent["Agent hoặc SDK"] --> HTTP["Code Mode HTTP"]
    Agent --> MCP["MCP adapter nhỏ"]
    HTTP --> Host["Dịch vụ Code Mode"]
    MCP --> Host
    Host --> Runner["Runner JavaScript cô lập"]
    Runner --> Broker["Bộ trung gian chức năng quản lý công việc"]
    Broker --> Store["ProjectStore và SQLite"]
    Host --> Review["Xem trước và duyệt trên UI"]
    Store --> Events["Lịch sử và SSE"]
```

- **Host** xác thực project và agent, quản lý hạn mức, kết quả và bản xem trước.
- **Runner** tạo môi trường JavaScript mới cho từng lượt. Guest nhận đối tượng `duxtea` và dữ liệu JSON được cấp cho lượt đó.
- **Bộ trung gian** xác thực schema, quyền và phạm vi ở mỗi lời gọi. Hàm nghiệp vụ dùng chung với `ProjectStore` và các luật hiện có cho task con, phiên bàn giao và chuyển cột. Code Mode nhận DTO có kiểu, tách khỏi cách hiển thị văn bản của tool MCP.
- **Adapter MCP** công bố `list_capabilities` và `run_code`. Client riêng dùng API HTTP. Khi agent cần thêm chức năng, nó tải schema theo tên hoặc theo trang.

### Runtime đề xuất

Thử nghiệm QuickJS biên dịch ra WebAssembly trong tiến trình runner riêng. Mỗi lượt dùng instance mới và trao đổi JSON với host. Áp giới hạn heap, stack và ngắt thực thi trong VM, thêm watchdog ở tiến trình cha. Khóa phiên bản gói WASM và kiểm tra cách đóng gói cùng bản thực thi Bun trên Windows và Linux trước khi bật ghi dữ liệu. Runner lỗi hoặc bị dừng chỉ ảnh hưởng lượt chạy tương ứng. [QuickJS Emscripten — Runtime và giới hạn](https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten-core/classes/QuickJSRuntime.md)

## 3. Phạm vi chức năng

| Giai đoạn | Chức năng đề xuất | Điều kiện |
| --- | --- | --- |
| 1 · Đọc | `duxtea.board.overview()`, `duxtea.tasks.list()`, `duxtea.tasks.get()`, `duxtea.plans.get()`, `duxtea.activity.list()` | Đọc đúng một project. Danh sách hỗ trợ lọc, sắp xếp và phân trang. Kết quả dùng DTO được phép. |
| 2 · Soạn thay đổi | `duxtea.draft.createTask()`, `patchTask()`, `updateChecklist()`, `addComment()`, `moveTask()` | Các hàm đề xuất thay đổi. Người điều phối duyệt cả gói. Tạo task trong gói áp dụng cho ticket có thể ghi trọn trong SQLite, như ticket chưa cần tạo nhánh. |
| 3 · Vòng đời | Lệnh riêng cho `start`, `prepareHandoff`, `resume` và `finish` | Host thực thi workflow hiện hành với quyền và phiên bàn giao. Mỗi thao tác có kết quả riêng khi có bước Git hoặc worktree. |

Các quyền xác nhận bàn giao, duyệt task, merge và **Sync nhánh gốc** nằm ở UI dành cho người điều phối. Danh mục Code Mode tập trung vào nghiệp vụ quản lý công việc và các bước vòng đời đã được DuxTea kiểm soát.

### Ví dụ đọc

```javascript
async () => {
  const result = await duxtea.tasks.list({
    role: "pending_merge",
    sort: "updated_asc",
    limit: 5
  });
  return {
    total: result.total,
    tasks: result.items.map(({ id, title, updated }) => ({ id, title, updated }))
  };
}
```

`total` là số task khớp bộ lọc trong phạm vi đọc của agent. Ví dụ chỉ trả 5 mục để model có bản tóm tắt gọn.

## 4. Hợp đồng API

| Tương tác | Hợp đồng |
| --- | --- |
| `GET /api/p/:pid/code-mode/capabilities` | Phiên bản SDK, danh mục được cấp quyền và schema. Hỗ trợ tìm theo tên và phân trang. |
| `POST /api/p/:pid/code-mode/runs` | Nhận `requestId`, `code`, `mode` là `read` hoặc `draft`, và `sdkVersion`. Trả `runId`, trạng thái, kết quả JSON, số lời gọi và thời lượng. Chế độ draft có thể trả `proposalId`. |
| `GET /api/p/:pid/code-mode/runs/:id` | Chủ lượt chạy hoặc người điều phối đọc trạng thái và kết quả cho phép. Dùng khi mất phản hồi hoặc cần theo dõi lượt đang chạy. |
| `POST /api/p/:pid/code-mode/runs/:id/cancel` | Hủy lượt đang chờ hoặc đang chạy. |
| API trên UI | Xem, duyệt và từ chối bản xem trước. Xác nhận gửi phiên bản bản xem trước và request ID riêng để chống áp dụng trùng. |
| MCP `list_capabilities` và `run_code` | Gọi cùng dịch vụ và schema. Trả kết quả có cấu trúc để client xử lý. |

Lượt chạy dùng trạng thái `queued`, `running`, `succeeded`, `failed`, `canceled`, `timed_out`. Bản xem trước dùng `pending`, `applied`, `rejected`, `expired`, `stale`. Lượt draft có thể thành công trong khi thay đổi vẫn chờ duyệt.

**Thử lại.** Request ID là UUID trong phạm vi project và agent. Cùng ID và payload trả lại lượt hoặc kết quả đã ghi. Dùng lại ID với payload khác trả xung đột. Khi server khởi động lại, lượt đang chờ hoặc đang chạy chưa kết thúc được đánh dấu thất bại. Bản xem trước đã lưu có thể dùng đến hạn sau khi kiểm tra lại quyền và phiên bản task.

**Phân chế độ.** Lượt `read` chỉ nhận các hàm đọc. Lượt `draft` nhận thêm các hàm tạo đề xuất. Áp dụng đề xuất là hành động riêng của người điều phối trên UI.

| Mã lỗi | Trường hợp |
| --- | --- |
| `INVALID_REQUEST` | Sai schema, cú pháp hoặc phiên bản SDK. |
| `UNAUTHORIZED` / `FORBIDDEN` | Sai thông tin xác thực, quyền hoặc phạm vi chức năng. |
| `NOT_FOUND` | Tài nguyên hoặc lượt chạy không có trong phạm vi truy cập. |
| `LIMIT_EXCEEDED` / `TIMEOUT` | Vượt hạn mức của runner hoặc broker. |
| `CONFLICT` / `STALE_PROPOSAL` | Sai request ID, phiên bản task hoặc trạng thái bản xem trước. |
| `RUNNER_UNAVAILABLE` | Runner lỗi hoặc gói WASM chưa sẵn sàng. |

## 5. Xác thực, sandbox và hạn mức

- Code Mode tắt mặc định và bật theo project. Người điều phối cấp credential có hạn cho agent, gắn với project và phạm vi chức năng. Client gửi qua header xác thực. Host lưu dấu kiểm chứng credential và xác minh lại quyền trên mỗi lời gọi.
- Phát hành credential, duyệt và từ chối cần phiên điều phối đã xác thực với quyền trên project tương ứng. UI tạo phiên bằng mã ghép nối một lần qua ứng dụng cục bộ. Endpoint ghi dùng kiểm tra cùng origin và chống CSRF. Loopback giới hạn nơi gửi request, còn phiên xác thực xác định ai được thao tác.
- Danh tính ghi vào lịch sử đến từ credential. Project trong URL phải khớp phạm vi cấp. Broker áp dụng quyền đọc của DuxTea trước khi trả dữ liệu, bao gồm việc lọc task chỉ dành cho người dùng và tài nguyên của project khác.
- Giao diện guest chỉ gồm JavaScript và các hàm `duxtea` được cấp. Kết nối ra ngoài guest chỉ qua broker JSON. Filesystem, tiến trình, mạng, biến môi trường và trình tải module tùy ý nằm ngoài danh mục chức năng.
- Broker giới hạn schema và kích thước theo byte cho cả đầu vào lẫn đầu ra. Code, credential và nội dung thô của kết quả được giữ ngoài log hoạt động. Audit tối thiểu gồm digest mã, project, agent, chức năng, số lời gọi, thời lượng, lỗi và người duyệt khi có ghi. Mã phiên bàn giao và thông tin Git thuộc host.
- Runner dừng tại deadline, khi bị hủy hoặc khi vi phạm giới hạn. Lời gọi broker đến muộn sau khi lượt kết thúc bị từ chối. Board và SSE vẫn phục vụ qua tiến trình chính khi runner lỗi.

| Tài nguyên | Mức ban đầu để benchmark |
| --- | --- |
| Mã nguồn UTF-8 | 16 KiB |
| Heap VM và stack | 32 MiB heap, 512 KiB stack |
| Thời gian | 1,5 giây thực thi guest, 5 giây toàn lượt |
| Lời gọi broker | 16 lời gọi, tối đa 50 dòng mỗi trang và 200 dòng toàn lượt |
| Kết quả | 32 KiB JSON gồm nội dung và metadata |
| Song song | 1 lượt hoạt động mỗi agent và 2 lượt toàn server |
| Bản xem trước | Tối đa 20 thay đổi, hiệu lực 10 phút |

## 6. Xem trước và áp dụng thay đổi

1. Script draft đọc dữ liệu, dùng hàm `duxtea.draft.*` để gom thao tác, rồi trả bản tóm tắt. Broker chuẩn hóa task ID, cột và trường thay đổi. Host ghi lại phiên bản hoặc dấu vân tay của dữ liệu liên quan.
2. DuxTea lưu bản xem trước hợp lệ với project, agent, thứ tự thao tác, dữ liệu trước/sau, phiên bản và thời hạn. Lượt script lỗi, hủy hoặc vượt giới hạn kết thúc ở báo cáo lỗi.
3. Người điều phối xem thay đổi theo task rồi duyệt hoặc từ chối. Lúc duyệt, host kiểm tra lại quyền, phiên bản, task con, cột, người phụ trách và trạng thái bàn giao.
4. Host áp dụng cả gói trong một giao dịch SQLite. Sự kiện áp dụng và dấu chống ghi trùng nằm trong giao dịch đó. Một thay đổi lỗi khiến cả gói rollback.
5. Sau commit, DuxTea phát SSE và đồng bộ các tệp dẫn xuất theo cấu hình project. Nếu lỗi ở bước sau commit, giao diện vẫn báo trạng thái đã áp dụng và chỉ ra bước đồng bộ cần thử lại.

Workflow tay như tạo worktree và nhận phiên bàn giao dùng lệnh vòng đời của giai đoạn 3. Host nhận thông tin phiên ngoài mã script, rồi gọi các kiểm tra hiện có. Một gói cập nhật SQLite dùng quy tắc nguyên tử ở trên. Một lệnh vòng đời có hiệu ứng Git báo trạng thái riêng của thao tác đó.

## 7. Giao diện và chuyển đổi

- **Cài đặt → Code Mode** hiển thị công tắc, trạng thái runner, nút cấp hoặc thu hồi quyền agent, bản xem trước chờ duyệt và lịch sử lượt chạy.
- **Hoạt động** hiển thị những lần áp dụng thay đổi, người duyệt và task liên quan. Lượt chỉ đọc dùng lịch sử Code Mode riêng.
- Bật Code Mode trên một project thử nghiệm trước. Giữ tích hợp cũ trong giai đoạn so sánh kết quả và quyền. Sau khi qua nghiệm thu vòng đời, cho phép chọn Code Mode làm giao diện chính của project. Chuyển lại cấu hình cũ vẫn dùng cùng dữ liệu công việc.

## 8. Ma trận kiểm thử

| ID | Kịch bản | Kết quả |
| --- | --- | --- |
| C01 | Tổng hợp task chờ merge bằng Code Mode và đối chiếu với MCP hiện tại | Số lượng, thứ tự và quyền lọc khớp. |
| C02 | Khám phá chức năng với hai mức quyền và SDK sai phiên bản | Chỉ hiện schema được cấp. Phiên bản sai có lỗi rõ ràng. |
| C03 | Kết hợp vòng lặp, điều kiện và nhiều truy vấn có phân trang | Kết quả đúng và báo đúng số lời gọi. |
| C04 | Truy cập task chỉ dành cho người dùng hoặc dữ liệu project khác | Broker lọc hoặc từ chối theo quyền, kể cả khi biết task ID. |
| C05 | Dùng credential sai, hết hạn hoặc bị thu hồi | Lượt chạy hoặc lời gọi tiếp theo bị từ chối. |
| C06 | Guest gọi một đối tượng ngoài SDK hoặc yêu cầu import module ngoài danh mục | Không có capability tương ứng. Lượt kết thúc có kiểm soát. |
| C07 | Vòng lặp dài, đệ quy sâu, dữ liệu lớn và quá số lời gọi | Hạn mức tương ứng ngắt lượt. Board vẫn phản hồi. |
| C08 | Hủy lượt, runner lỗi và khởi động lại server | Trạng thái kết thúc ổn định, slot được giải phóng, kết quả đã lưu vẫn đọc được. |
| C09 | Script draft lỗi sau khi gom một phần thao tác | Task giữ nguyên. Không có gói đủ điều kiện duyệt. |
| C10 | Duyệt gói cập nhật task, checklist và bình luận | Áp dụng toàn gói, ghi audit một lần và phát SSE sau commit. |
| C11 | Task, quyền hoặc phiên bàn giao đổi trong lúc chờ duyệt | Đánh dấu bản xem trước cũ và chặn ghi một phần. |
| C12 | Hai người duyệt đồng thời hoặc client gửi lại sau mất phản hồi | Một giao dịch áp dụng, các request sau đọc kết quả nhất quán. |
| C13 | Duyệt gói hết hạn, đã từ chối hoặc chứa thao tác không có quyền | Gói bị chặn với mã lỗi có thể xử lý. |
| C14 | Lỗi SQLite giữa gói hoặc lỗi phát SSE sau commit | SQLite rollback toàn gói khi lỗi trước commit. Lỗi sau commit giữ kết quả ghi đã lưu. |
| C15 | Thay payload khi gửi lại cùng request ID | Trả xung đột, giữ kết quả trước đó. |
| C16 | Bàn giao cho phiên mới rồi thử tiếp tục bằng mã phiên cũ | Chỉ phiên hợp lệ của đúng task được ghi. |
| C17 | Kiểm tra audit, SSE, phản hồi lỗi và JSON công khai | Chỉ có dữ liệu được phép và metadata. |
| C18 | Build web, chạy binary Bun trên Windows/Linux và chuyển về MCP cũ | Runner khởi tạo được trên hai nền tảng. Đổi cấu hình vẫn giữ dữ liệu task. |

**Đo hiệu quả.** Chạy cùng một yêu cầu tổng hợp và bộ dữ liệu cho hai giao diện. Đối chiếu kết quả, số lượt model gọi tool, số lần broker thực thi và số byte JSON trả về model. Báo số đo cùng môi trường kiểm thử.

## 9. Thứ tự triển khai

1. **Runner thử nghiệm** và kiểm chứng sandbox, hủy, hạn mức, gói WASM trên Windows/Linux.
2. **Code Mode chỉ đọc** với API HTTP, adapter MCP, danh mục chức năng và đối chiếu với tool hiện tại.
3. **Ghi có bản xem trước** với duyệt trên UI, giao dịch, retry, audit và SSE.
4. **Lệnh vòng đời** cho nhận việc, worktree, bàn giao, tiếp tục và hoàn thành.
5. **Chuyển chế độ mặc định** sau thử nghiệm một project và đối chiếu các kịch bản công việc hiện có.
