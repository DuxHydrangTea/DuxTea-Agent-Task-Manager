# Đặc tả bàn giao và tiếp tục task

**Trạng thái** · Triển khai theo AK-28–AK-32

**Phạm vi** · Bảng công việc web, MCP, SQLite và Git worktree của DuxTea

## 1. Mục tiêu

Khi một agent dừng giữa chừng, thành viên điều phối có thể chuyển task đang làm cho agent khác. Agent mới nhận được ghi chú, mục checklist còn lại và đúng thư mục Git worktree để tiếp tục. Checklist, bình luận, kế hoạch, commit và file cục bộ của task được giữ qua lần bàn giao.

DuxTea là ứng dụng cục bộ. Tên `agent` trong URL MCP là định danh trên bảng. Tín hiệu hoạt động cho biết có request gần đây. Quyền tiếp tục trong thiết kế này dùng một mã phiên để bảo vệ các lần ghi vào bảng. Với tiến trình Git, editor hoặc agent đã có quyền ghi vào thư mục, người điều phối phải xác nhận phiên cũ đã dừng trước khi cho phép tiếp tục. Trạng thái offline là thông tin tham khảo.

## 2. Vai trò và hành trình

| Vai trò | Hành động |
| --- | --- |
| Agent đang phụ trách | Dừng công việc trong worktree. Gửi ghi chú bàn giao gồm việc đã làm, việc còn lại và lỗi hoặc lệnh cần chạy tiếp. |
| Người điều phối trên web | Mở phiên bàn giao khi agent mất kết nối, xem thông tin bàn giao, kiểm tra phiên cũ đã dừng, xác nhận agent đích hoặc hủy. |
| Agent đích | Xem task đã sẵn sàng, nhận quyền tiếp tục và làm việc từ cùng worktree nếu task có worktree. |

### Bàn giao bình thường

1. Agent A dừng chỉnh sửa và gọi `prepare_handoff`. Task vẫn ở cột có vai trò **Đang làm** và người phụ trách vẫn là A. Bảng hiển thị **Chờ xác nhận bàn giao**. Quyền ghi của phiên A hết hiệu lực khi yêu cầu được lưu.
2. Người điều phối xem ghi chú, checklist hiện tại, người nhận và tình trạng worktree. Sau khi xác nhận phiên A đã dừng, họ xác nhận chuyển cho agent B. Bảng cập nhật người phụ trách thành B và hiển thị **Sẵn sàng tiếp tục**.
3. B gọi `resume_task`. Nếu cấu hình và trạng thái Git hợp lệ, MCP trả về vị trí làm việc, checklist hiện tại và thông tin bàn giao. B dùng mã phiên đã đăng ký khi ghi tiến độ hoặc bàn giao tiếp.
4. B gọi `finish_task` với mã phiên hiện tại để đưa task sang **Chờ duyệt**, theo các quy tắc hoàn thành và task con hiện hành.

### Khôi phục khi agent cũ mất kết nối

Người điều phối chọn **Bàn giao khi agent gián đoạn** trong chi tiết task, nhập lý do và các thông tin đã biết. Nguồn bàn giao được ghi là **Điều phối viên** và agent vẫn có thể xem lịch sử. Các bước xác nhận phiên cũ đã dừng, chọn người nhận và tiếp tục giống luồng bình thường. Nếu cần chờ một tiến trình kết thúc, giữ task ở **Chờ xác nhận bàn giao**.

## 3. Yêu cầu nghiệp vụ

| ID | Yêu cầu |
| --- | --- |
| R01 | Áp dụng cho task hoặc task con hiện có ở cột mang vai trò **Đang làm**, có người phụ trách là agent, và có thể thao tác qua MCP. Task cũ tiếp tục dùng luồng thường cho đến khi mở bàn giao lần đầu. |
| R02 | Ghi chú bàn giao bắt buộc có nội dung sau khi bỏ khoảng trắng đầu cuối, tối đa 4.000 điểm mã Unicode. Agent có thể đề xuất người nhận. Người điều phối xác nhận một agent hợp lệ trong danh sách thành viên mà bảng trả về. DuxTea hiện dùng chung danh sách thành viên trong DB, còn task và lịch sử được kiểm tra theo project. Bàn giao cho cùng tên agent được phép để thay phiên. |
| R03 | Tại mỗi thời điểm task có tối đa một phiên đang giữ quyền ghi. Mỗi lần bàn giao hoặc hủy quyền tăng phiên bản bàn giao. Cột giữ nguyên trong khi bàn giao và không chiếm thêm một suất WIP. |
| R04 | Người điều phối có thể đổi người nhận khi task đang **Sẵn sàng tiếp tục** nếu chưa có ai nhận quyền. Hủy bàn giao trả task về **Sẵn sàng tiếp tục** cho agent cũ sau khi kiểm tra tư cách thành viên, xác nhận phiên trước đã dừng chỉnh sửa và kiểm tra Git giống bước xác nhận. Nếu agent cũ đã bị xóa hoặc đổi vai trò, cần xác nhận agent thay thế. Agent cũ nhận lại bằng mã phiên mới. |
| R05 | Mở bàn giao và xác nhận trên web hiển thị người gửi, người nhận, ghi chú, thời điểm, số mục checklist còn lại và đường dẫn/nhánh khi có. MCP trả cả ảnh chụp lúc bàn giao và checklist hiện tại, có nhãn rõ cho mỗi phần. |
| R06 | Với task đã gắn worktree, cả xác nhận và tiếp tục phải kiểm tra worktree thuộc repo của dự án, khớp liên kết của task, tồn tại và đang checkout đúng nhánh. Kiểm tra trả về nhánh, HEAD, đường dẫn tuyệt đối và cờ có thay đổi chưa commit. |
| R07 | Worktree có thay đổi đang stage, chưa stage, file chưa được theo dõi hoặc file cục bộ vẫn có thể bàn giao. Các thao tác bàn giao chỉ đọc Git và SQLite ghi trạng thái bàn giao. Giữ nguyên HEAD, index và nội dung file. |
| R08 | Nếu worktree mất, sai nhánh, detached HEAD hoặc Git báo lỗi, hiển thị nguyên nhân và giữ trạng thái để thử lại. Người điều phối có thể khôi phục đường dẫn/nhánh đã ghi nhận bằng Git rồi xác nhận lại. Nếu worktree không thể khôi phục, luồng đóng có xác nhận giữ lại lý do và lịch sử. Nếu HEAD khác HEAD đã được người điều phối xác nhận, agent nhận phải chờ xác nhận lại. Cờ bẩn là chỉ báo cho người tiếp nhận. Nội dung file chưa commit vẫn nằm trong worktree. |
| R09 | Task chưa có đường dẫn worktree tại lúc mở bàn giao dùng chế độ `board_only`. MCP trả thông tin nhánh nếu có. Setting **Dùng Git Worktree riêng cho mỗi task** điều khiển tạo worktree khi bắt đầu task. Khi bàn giao, hệ thống dựa trên liên kết đã có của task. Task có đường dẫn đã ghi nhận cần worktree hợp lệ ở đúng đường dẫn đó. |
| R10 | Agent hiện tại cần quyền `edit` để mở bàn giao hoặc nhận phiên. Quyền `move`, `comment` và các quyền khác vẫn áp dụng cho từng thao tác hiện hành. Chỉ người điều phối qua web được mở bàn giao khi gián đoạn, xác nhận dừng phiên cũ, đổi người nhận hoặc hủy. |
| R11 | Áp dụng kiểm tra phiên ở lớp lưu trữ cho tất cả thao tác MCP ghi vào task khi hàng đang `pending`, `ready` hoặc `active`. Bao phủ đường ghi đơn, ghi hàng loạt và ghi vào task liên quan như cập nhật quan hệ cha–con hoặc xóa cây task. Chặn đổi người phụ trách qua trường thông thường khi bàn giao đang mở. |
| R12 | Trong lúc bàn giao, chặn thao tác làm mất hiệu lực ảnh chụp hoặc worktree, gồm đổi nhánh, đổi worktree, xóa task hoặc xóa cha có task con đang bàn giao, chuyển cột, đổi cờ chỉ dành cho người dùng và đổi người phụ trách trực tiếp. Người điều phối vẫn có thể cập nhật mô tả/checklist. Với task đang có phiên hoạt động, việc thu hồi khẩn đi qua luồng **Bàn giao khi agent gián đoạn**. |
| R13 | Mỗi lần chuyển trạng thái phải cập nhật người phụ trách, phiên bản, thông tin phiên và lịch sử trong cùng một giao dịch SQLite. SSE phát sau khi commit. Request trùng trả trạng thái phù hợp và không nhân bản sự kiện. |
| R14 | Mã phiên là bí mật do client tạo. Board, SSE, comment, log và các API đọc chỉ trả metadata an toàn. Lịch sử ghi ai làm gì, với ai, khi nào, nguồn bàn giao và mã task. |
| R15 | Hoàn thành một task có phiên đang hoạt động phải xác thực phiên, giữ quy tắc task con, thu hồi phiên và chuyển cột trong cùng một giao dịch. Chọn cột và kiểm tra quyền theo hành vi `finish_task` hiện tại. Nếu kiểm tra hoàn thành thất bại, phiên vẫn hoạt động. Sau khi đưa sang review hoặc đóng, các thao tác review của người điều phối theo luồng hiện tại. Nếu đưa task đã bàn giao trở lại **Đang làm**, tạo trạng thái **Sẵn sàng tiếp tục** cho agent hợp lệ hiện tại. Nếu chưa có agent hợp lệ, yêu cầu người điều phối chọn người nhận trước. |
| R16 | Giao diện có trạng thái chờ/rỗng/lỗi, hỗ trợ bàn phím, focus sau hộp xác nhận, thông báo trạng thái cho trình đọc màn hình và làm mới khi nhận SSE hoặc kết nối lại. Dùng ghi chú Markdown an toàn theo cơ chế render đã có. |

## 4. Mô hình trạng thái

| Trạng thái | Người phụ trách trên bảng | Ai có thể ghi qua MCP | Hành động tiếp theo |
| --- | --- | --- | --- |
| `legacy` · Luồng hiện tại | Theo task | Theo quy tắc hiện tại | Agent chuẩn bị bàn giao hoặc người điều phối mở khôi phục. |
| `pending` · Chờ xác nhận bàn giao | Agent cũ | Tạm dừng mọi lần ghi có liên quan tới task | Người điều phối xác nhận, hoặc hủy và trả về agent cũ. |
| `ready` · Sẵn sàng tiếp tục | Agent đã được duyệt | Agent đích được gọi `resume_task` | Agent nhận quyền. Người điều phối có thể đổi người nhận hoặc xác nhận lại ảnh chụp Git. |
| `active` · Đã tiếp tục | Chủ phiên | Chủ phiên với đúng mã phiên và đúng quyền | Agent ghi tiến độ, hoàn thành, hoặc mở lần bàn giao mới. Người điều phối có thể mở khôi phục. |
| `inactive` · Đã rời luồng thực thi | Giữ người đã xử lý | Thêm bình luận phục vụ review nếu được phép | Người điều phối có thể review, đóng hoặc đưa lại về luồng thực thi. |

**Thay đổi thành viên và quyền.** Khi xóa hoặc đổi vai trò của agent đang là người nhận hoặc chủ phiên, cập nhật các task `ready` và `active` liên quan về `pending`, thu hồi phiên và giữ tên agent cũ trong lịch sử. Người phụ trách có thể để trống cho đến lúc điều phối xác nhận người nhận mới. Áp dụng cả khi chỉnh danh sách thành viên từ project khác. Xóa agent cũ khỏi một task đã `pending` giữ nguyên ghi chú và thông tin nguồn. Mỗi lần ghi đều kiểm tra quyền hiện hành. Tắt quyền `edit` chặn các thao tác cần quyền đó, gồm nhận phiên và cập nhật checklist.

**Chuyển cột và WIP.** Từ `pending`, `ready` và `active`, chặn chọn cột trực tiếp. Với `active`, `finish_task` là đường hoàn thành qua MCP. Người điều phối muốn đóng trực tiếp một task đang bàn giao dùng xác nhận riêng rằng phiên hiện tại đã dừng. Thao tác đóng thu hồi quyền, lưu một sự kiện và đưa task sang `inactive`. Chặn đổi/xóa vai trò cột hoặc xóa dự án nếu thao tác đó loại bỏ cột thực thi đang được một task `pending`, `ready` hoặc `active` dùng. Các thay đổi tiêu đề cột giữ nguyên hiệu lực.

**Chọn task từ MCP.** `next_task` ưu tiên task `ready` đã được giao đúng agent. `start_task` trên task `pending`, `ready` hoặc `active` trả trạng thái và chỉ dẫn tiếp theo. Agent dùng `resume_task` cho `ready` và giữ mã phiên hiện tại khi đã `active`. Các tool đọc hiện có vẫn dùng được theo quyền hiện tại, kèm trạng thái bàn giao trong chi tiết task.

**Vòng đời phiên.** Phiên giữ hiệu lực qua khởi động lại server cho đến khi bàn giao, thu hồi hoặc hoàn thành. Nếu client mất mã phiên, người điều phối dùng luồng khôi phục để kiểm tra phiên cũ đã dừng và cấp quyền cho một phiên mới. Điều này tránh cấp lại quyền chỉ vì agent tạm ngừng gửi request.

## 5. Hợp đồng dữ liệu và API

### Dữ liệu cần lưu

| Nhóm | Trường tối thiểu |
| --- | --- |
| Trạng thái task | `projectId`, `taskId`, `state`, `revision`, `fromAgent`, `targetAgent`, `snapshotId`, cờ `worktreeRequired`. |
| Ảnh chụp bàn giao | Ghi chú, nguồn `agent`/ `coordinator`, người tạo, thời điểm, nhánh, đường dẫn, HEAD đầy đủ nếu đọc được, cờ bẩn, danh sách mục checklist còn mở. Xác nhận lại lưu ảnh chụp Git mới và giữ lịch sử ảnh chụp cũ. |
| Phiên hiện tại | Định danh chủ phiên, hash của mã phiên và phiên bản lúc cấp. Client sinh 32 byte ngẫu nhiên, mã hóa base64url và gửi qua body. Server lưu hash và so sánh theo cách tránh rò qua thời gian. |
| Chống ghi trùng | `requestId` dạng UUID, thao tác, người gọi, dấu vân tay payload và phiên bản kết quả. Dấu vân tay đưa hash của mã phiên vào phép so sánh. Giữ khóa thao tác trong vòng đời task. Khi xóa task, dọn các bản ghi và ảnh chụp cùng dữ liệu của task. |

### Tương tác đề xuất

| Kênh | Tương tác | Đầu vào và kết quả |
| --- | --- | --- |
| MCP | `prepare_handoff` | Task ID, ghi chú, agent đề xuất tùy chọn, `requestId`, `expectedRevision`, mã phiên khi đã `active`. Trả trạng thái `pending` và ảnh chụp bàn giao. |
| Web | Mở khôi phục | Task ID, lý do dạng ghi chú, `requestId`, `expectedRevision`. Trả `pending`. Màn hình yêu cầu xác nhận dừng phiên cũ ở bước sau. |
| Web | Xác nhận / đổi người nhận / xác nhận lại | Task ID, agent đích, xác nhận rõ ràng rằng phiên cũ đã dừng, `requestId`, `expectedRevision`. Thực hiện kiểm tra Git và trả `ready`. |
| Web | Hủy / đóng có xác nhận | Task ID, `requestId`, `expectedRevision`. Chọn hành động, lý do và xác nhận dừng phiên theo tình huống. Trả trạng thái và người phụ trách hiện hành. |
| MCP | `resume_task` | Task ID, `expectedRevision`, `requestId`, mã phiên client mới. Trả trạng thái `active`, vị trí làm việc hoặc `board_only`, nhánh/HEAD khả dụng, ghi chú, checklist hiện tại và ảnh chụp lúc bàn giao. |
| MCP | Ghi vào task đã tham gia bàn giao | Kèm phiên bản và mã phiên đối với task đang `active`. Với tool nhiều task, mỗi task có phiên cung cấp mã riêng. Kiểm tra tất cả trước khi ghi. |
| Web và MCP | Đọc tình trạng | Trả trạng thái, phiên bản hiện tại, người nhận, snapshot và các lỗi có thể xử lý. Phản hồi đọc chỉ chứa metadata được phép. |

`expectedRevision` là số nguyên không âm và có giá trị 0 cho task thuộc luồng cũ. Chuẩn hóa mã task và định danh theo quy tắc hiện có của dự án. UI và MCP dùng chung mã lỗi miền sau. HTTP trả mã tương ứng. MCP giữ quy ước lỗi tool và trả mã miền trong nội dung có cấu trúc.

| Mã lỗi | HTTP | Khi dùng |
| --- | --- | --- |
| `INVALID_INPUT` | 400 | Ghi chú hoặc dữ liệu không đúng hợp đồng. |
| `FORBIDDEN` | 403 | Sai vai trò, thiếu quyền, task chỉ dành cho người dùng hoặc sai người nhận. |
| `NOT_FOUND` | 404 | Project hoặc task không tồn tại hay nằm ngoài phạm vi được đọc. |
| `CONFLICT` | 409 | Sai trạng thái, phiên bản cũ, phiên đã bị thu hồi hoặc dùng lại `requestId` với payload khác. |
| `WORKTREE_BLOCKED` | 409 | Thiếu worktree, liên kết Git sai, lệch nhánh, detached HEAD hoặc HEAD cần xác nhận lại. |
| `RETRYABLE` | 503 | Git, SQLite hoặc tài nguyên tạm thời gặp lỗi. Hiển thị lỗi có thể thử lại. |

### Tính nguyên tử và thử lại

- So sánh phiên bản và kiểm tra trạng thái lần cuối trong giao dịch ghi SQLite. Hai agent hoặc hai tiến trình nhận cùng một task thì chỉ một thay đổi được commit. Lưu lịch sử sau cùng điều kiện thắng giao dịch.
- Thực hiện kiểm tra Git trước giao dịch và so sánh phiên bản khi ghi. Kiểm tra Git phát hiện thay đổi quan sát được tại thời điểm kiểm tra. Sau khi người điều phối xác nhận phiên cũ đã dừng, các bên chỉnh sửa bên ngoài phải tuân theo cùng quy ước sở hữu worktree.
- Nếu mất phản hồi sau commit, client lặp lại cùng `requestId`, payload và mã phiên. Nếu lần nhận đó vẫn đang sở hữu task, trả lại thành công. Nếu đã có bàn giao khác, trả `CONFLICT` kèm trạng thái hiện hành. Nếu request đã hoàn thành task và trạng thái vẫn phù hợp, trả kết quả đã ghi.
- Ghi hàng loạt kiểm tra trước người sở hữu và phiên bản của tất cả task trong giao dịch. Nếu một task không hợp lệ, toàn bộ phần ghi bị từ chối. Với lệnh trên task cha, áp dụng kiểm tra cho mọi task con bị tác động.
- Một thay đổi thành công tạo một sự kiện miền cho UI và SSE. Lỗi phát thông báo hoặc mất kết nối SSE sau commit dùng tải lại board để lấy dữ liệu đã commit.

## 6. Thiết kế giao diện

- Ngăn chi tiết task hiển thị **Bàn giao task** theo vai trò và nút **Bàn giao khi agent gián đoạn** cho người điều phối. Trên thẻ chỉ cần nhãn **Chờ xác nhận bàn giao** hoặc **Sẵn sàng tiếp tục**. Khi đã tiếp tục, người phụ trách trên thẻ đủ để nhận biết.
- Form mở bàn giao có ghi chú bắt buộc và người nhận đề xuất tùy chọn. Hộp duyệt hiển thị người cũ → người nhận, nhánh, HEAD, đường dẫn, mục checklist còn lại và thông tin liên quan đến worktree. Hành động xác nhận cần lựa chọn rõ ràng **Tôi đã kiểm tra phiên cũ đã dừng chỉnh sửa**.
- Nếu worktree bị chặn, hiển thị nguyên nhân tại hành động xác nhận hoặc tiếp tục. Nếu task chạy ở chế độ `board_only`, hiển thị **Task không có worktree được chỉ định**. Người điều phối có thể sao chép đường dẫn bằng điều khiển Worktree hiện có khi đường dẫn hợp lệ.
- Trên MCP, cập nhật hướng dẫn workflow để agent giữ mã phiên trong phiên làm việc và dùng `resume_task` khi được bàn giao. Ghi chú và trạng thái đọc được qua `get_task`. Giao diện lịch sử sắp theo thời điểm.

## 7. Ma trận test

**Mức kiểm thử** · **Unit** kiểm luật và chuẩn hóa dữ liệu. **Store** chạy SQLite thật. **Git** dùng repo tạm, branch và worktree thật. **MCP/API** chạy qua Hono và sử dụng endpoint thật trong bộ test. **E2E** dùng trình duyệt với fixture SQLite và Git. Mỗi test ghi rõ trạng thái quan sát được. Ca lỗi xác minh không có event chuyển trạng thái.

### Khởi tạo, quyền và chuyển trạng thái

| ID | Yêu cầu | Mức | Thiết lập và thao tác | Kết quả |
| --- | --- | --- | --- | --- |
| T01 | R01, R02, R05 | MCP/API | A phụ trách task Đang làm và gửi ghi chú hợp lệ. | `pending`. Vẫn gán A. Cột giữ nguyên. Lưu bản chụp và một event. |
| T02 | R01, R10 | MCP/API | Thử mở bàn giao cho task ở Cần làm, Chờ duyệt, Hoàn thành, Không thực hiện, task chưa giao, giao cho người dùng hoặc chỉ dành cho người dùng. | Từng trường hợp bị từ chối theo mã lỗi. Board giữ dữ liệu. |
| T03 | R01, R03 | Store | Đổi tên cột Đang làm nhưng giữ vai trò, rồi bàn giao khi WIP đang đầy. | Áp dụng đúng vai trò. Số lượng ticket trong cột giữ nguyên. |
| T04 | R02 | Unit | Ghi chú rỗng, toàn khoảng trắng, đúng 4.000 và quá 4.000 ký tự, gồm tiếng Việt và emoji. | Từ chối rỗng/quá giới hạn. Giữ Unicode cho giá trị hợp lệ. |
| T05 | R02, R10 | MCP/API | Đề xuất hoặc xác nhận cho người dùng thường, agent đã xóa, tên không tồn tại, agent hợp lệ. | Chỉ agent hợp lệ được chấp nhận. |
| T06 | R02, R10 | MCP/API | A thiếu `edit`, agent khác có quyền `edit`, hoặc A đang là người phụ trách và có quyền. | Chỉ trường hợp cuối được mở bàn giao. |
| T07 | R10 | MCP/API | Agent cố xác nhận người nhận, hủy hoặc mở khôi phục bằng MCP. | Các hành động điều phối bị từ chối hoặc không có trên bề mặt MCP. |
| T08 | R03, R04, R10 | Store | Xác nhận khi thiếu xác nhận dừng phiên, rồi xác nhận với agent hợp lệ và đúng phiên bản. | Lần đầu giữ `pending`. Lần sau gán agent đích và chuyển `ready`. |
| T09 | R02, R03, R14 | MCP/API | Thay phiên cho chính agent A như một bàn giao bình thường. | Phiên cũ bị thu hồi. A nhận lại với mã mới và lịch sử ghi nhận hai lần nhận khác nhau. |
| T10 | R04 | Store | Đang `ready` cho B, điều phối chuyển sang C. | Tăng phiên bản. B bị từ chối và C được nhận. |
| T11 | R04 | Store | Hủy từ `pending` hoặc `ready` khi A vẫn hợp lệ. | Task về `ready` cho A. Lần ghi bằng mã cũ bị từ chối. |
| T12 | R04 | Store | Hủy sau khi xóa A hoặc chuyển A thành người dùng thường. | Giữ trạng thái. Chỉ tiếp tục sau khi chọn agent thay thế hợp lệ. |
| T13 | R03, R08, R10 | E2E | Agent biến mất không có ghi chú, người dùng mở khôi phục và đọc dữ liệu. | Có lý do, nguồn điều phối viên và trạng thái `pending`. Offline không tự cấp quyền. |
| T14 | R03, R10 | MCP/API | Nhận task từ `legacy`/ `pending`/ `inactive`, hoặc sai agent ở `ready`. | Các lần nhận đều bị từ chối. Chỉ agent đích ở `ready` nhận được quyền. |
| T15 | R01, R10 | MCP/API | Trùng mã task ở hai project hoặc gửi sai project ID. | Chỉ project đúng được đọc/ghi. Trường hợp ngoài phạm vi trả lỗi phù hợp. |

### Worktree và nội dung bàn giao

| ID | Yêu cầu | Mức | Thiết lập và thao tác | Kết quả |
| --- | --- | --- | --- | --- |
| T16 | R05, R06 | Git + MCP/API | Task có worktree sạch, chuyển A → B rồi B tiếp tục. | Trả đúng đường dẫn, nhánh và HEAD. Vẫn có cùng một worktree. |
| T17 | R06, R07 | Git | Worktree có file stage, unstaged, untracked và ignored. Chạy cả ba bước. | Có chỉ báo thay đổi Git khi phù hợp. Xác minh hash, index, file và byte trước/sau giữ nguyên. |
| T18 | R06, R07 | Git | Tạo worktree ở repo path có dấu cách và Unicode, có junction/symlink `node_modules` nếu nền tảng hỗ trợ. | Đường dẫn đúng và nội dung qua junction/symlink còn nguyên sau bàn giao. |
| T19 | R06, R08 | Git | Xóa worktree giữa lúc mở bàn giao và xác nhận, rồi lặp lại ca xóa giữa xác nhận và nhận quyền. | Bước tương ứng báo thiếu worktree, giữ trạng thái và không tạo clone/worktree mới. |
| T20 | R06, R08 | Git | Path tồn tại nhưng là thư mục thường, worktree repo khác hoặc worktree task khác. | Trả `WORKTREE_BLOCKED` theo nguyên nhân. Giữ nguyên thư mục và dữ liệu. |
| T21 | R06, R08 | Git | Worktree checkout nhánh khác hoặc detached HEAD. | Bị chặn. Sau khi khôi phục đúng nhánh, có thể thử lại. |
| T22 | R08 | Git | Commit mới xuất hiện sau khi người điều phối xác nhận. B gọi nhận quyền. | Báo HEAD đã đổi. Sau xác nhận lại, B nhận đúng HEAD mới. |
| T23 | R06, R07 | Git | Worktree bị Git lock để chống dọn dẹp, nhánh đúng và có thể đọc. | Bàn giao tiếp tục được. Cờ lock và nội dung worktree giữ nguyên. |
| T24 | R06, R08 | Git | Giả lập Git không sẵn có hoặc `git status` thất bại khi xác nhận/nhận quyền. | Trả lỗi rõ. Không cấp phiên. Thử lại khi Git hoạt động thì thành công. |
| T25 | R09 | Store + MCP/API | Tắt worktree và task chưa từng gắn worktree. | B nhận `board_only`, giữ nhánh nếu có. Payload không điền đường dẫn thay thế. |
| T26 | R09 | Store + Git | Bật worktree sau khi task đã bắt đầu theo luồng cũ và chưa được gắn worktree. | Tiếp tục ở chế độ `board_only`. Task mới vẫn tạo worktree theo setting. |
| T27 | R06, R09 | Store + Git | Tắt setting sau khi task đã có worktree. | Tiếp tục chỉ với worktree đã ghi nhận, giữ đúng đường dẫn. |
| T28 | R05 | MCP/API | Người dùng sửa checklist sau khi A ghi bàn giao, trước lúc B tiếp tục. | Snapshot cũ giữ nguyên. Payload hiện hành cho B có checklist mới. |
| T29 | R05, R08 | MCP/API | Agent mất kết nối, điều phối lưu lý do và ảnh chụp Git ban đầu chưa đọc được. | Lưu ghi chú và lịch sử ở `pending`. Việc xác nhận vẫn đòi kiểm tra Git đầy đủ. |
| T30 | R06, R07 | Git | Trong repo gốc và worktree của task khác đều có file đang sửa. | B tiếp tục trong worktree đúng. HEAD, index và file của hai path kia giữ nguyên. |

### Phiên, ghi đồng thời và phục hồi

| ID | Yêu cầu | Mức | Thiết lập và thao tác | Kết quả |
| --- | --- | --- | --- | --- |
| T31 | R03, R13 | Store | Hai kết nối SQLite đồng thời gửi xác nhận cho B và C với cùng phiên bản. | Đúng một người nhận được lưu. Kết nối thua trả `CONFLICT`. Một event xác nhận. |
| T32 | R03, R13 | Store + MCP/API | Hai phiên cùng tên B gọi `resume_task` với mã và request ID khác nhau. Dùng barrier để cùng đọc `ready`. | Chỉ một mã có quyền ghi. Kết nối còn lại bị từ chối. Một event nhận task. |
| T33 | R13 | Store + MCP/API | Gửi hai request giống nhau, gồm ca response đầu mất sau commit. Lặp với từng thao tác đổi trạng thái. | Cùng một kết quả khi phiên bản còn phù hợp. Một event. Khóa request giữ qua khởi động lại. |
| T34 | R13, R14 | Store + MCP/API | Dùng lại request ID với ghi chú, người đích hoặc mã phiên khác. | `CONFLICT`. Không lộ mã phiên. Không ghi thêm dữ liệu. |
| T35 | R03, R13 | Store | Xác nhận đổi người nhận cạnh tranh với việc B nhận quyền. | Chỉ một trạng thái hợp lệ. Người đã mất quyền không ghi được. |
| T36 | R03, R13 | Store | Request hủy và request nhận quyền đến đồng thời. | Chỉ một trạng thái được commit. Lịch sử và người phụ trách khớp trạng thái thắng. |
| T37 | R11, R13 | Store + MCP/API | B đang có quyền. Thao tác cập nhật checklist cạnh tranh với việc điều phối thu hồi phiên. | Thao tác ghi chỉ thắng nếu commit trước thu hồi. Sau thu hồi mã cũ bị chặn. |
| T38 | R13 | MCP/API | A thử lại một lệnh `resume_task` cũ sau khi quyền đã cấp sang B. | Trả `CONFLICT` và trạng thái hiện tại. Không phục hồi quyền của A. |
| T39 | R03, R13 | Store | Chèn lỗi SQLite giữa cập nhật assignee và chèn lịch sử. Làm tương tự giữa thu hồi phiên và chuyển cột. | Rollback toàn phần. Không phát SSE. Retry thành công chỉ tạo một event. |
| T40 | R13, R14 | Store | Khởi động lại với board chứa task ở cả `pending`, `ready`, `active` và `inactive`. | Khôi phục đúng state, revision, snapshot và quyền theo phiên. Không phát lại sự kiện. |
| T41 | R13, R16 | E2E | Mất SSE trước khi confirm thành công, mở lại kết nối từ browser thứ hai. | Hai tab đồng bộ trạng thái board khi tải lại. Lịch sử chỉ có một lần chuyển. |
| T42 | R10, R11 | MCP/API | Agent B gọi ghi với mã thiếu, sai, hết hiệu lực, mã của task khác hoặc mã hợp lệ nhưng thuộc agent khác. | Tất cả bị từ chối. Bản ghi task và event giữ nguyên. |
| T43 | R11, R12 | MCP/API | Duyệt từng tool MCP ghi đơn, ghi nhiều task, ghi bình luận, checklist, plan, chuyển cột, đổi assignee, quan hệ cha–con và xóa. | Tool phù hợp với hợp đồng phiên. Đường ghi vòng bị chặn. Thêm test vào bộ này khi có tool ghi mới. |
| T44 | R11, R13 | Store + MCP/API | Lệnh hàng loạt gồm task có phiên hợp lệ nằm cùng lệnh với task có phiên sai. | Toàn bộ lệnh rollback. Từng task giữ dữ liệu và lịch sử trước lệnh. |
| T45 | R12 | MCP/API | Thử xóa cha chứa task con đang bàn giao hoặc chuyển quan hệ cha–con làm mất scope hợp lệ. | Chặn trước ghi/xóa. Task, comment và worktree vẫn tồn tại. |
| T46 | R12 | MCP/API | Khi bàn giao đang mở, thử đổi nhánh, đổi người phụ trách trực tiếp và bật cờ chỉ dành cho người dùng qua web hoặc API. | Mỗi thao tác bị chặn cả từ UI và gọi endpoint trực tiếp. |
| T47 | R12, R15 | Store | Đổi tên, đổi vai trò hoặc xóa cột Đang làm trong khi tồn tại task đang tham gia bàn giao. | Đổi tên được. Thay đổi loại bỏ vai trò/cột bị chặn. Trạng thái task giữ nguyên. |
| T48 | R14 | MCP/API | Kiểm tra board JSON, SSE, history, comment, `get_task`, log và phản hồi lỗi sau khi liên tiếp nhận/hủy. | Không tìm thấy mã phiên thô hay hash trong các bề mặt đó. |
| T49 | R02, R13, R14 | Store | Phát lại request ID giống nhau ở task hoặc project khác. Thử xóa task đã kết thúc. | Phạm vi chống trùng độc lập. Dữ liệu bàn giao của task bị xóa theo dữ liệu task. |
| T50 | R04, R10, R11 | MCP/API | Agent bị xóa hoặc mất quyền sau khi đã nhận. Thử viết bằng mã hiện tại. | Chặn ghi. Người điều phối thực hiện luồng khôi phục để cấp cho agent hợp lệ. |

### Hoàn thành, tương thích và giao diện

| ID | Yêu cầu | Mức | Thiết lập và thao tác | Kết quả |
| --- | --- | --- | --- | --- |
| T51 | R10, R15 | MCP/API | B có mã phiên hợp lệ gọi `finish_task` với summary và quyền phù hợp. | Chuyển sang Chờ duyệt, lưu summary một lần, về `inactive) và thu hồi quyền. |
| T52 | R10, R15 | Store + MCP/API | B gọi hoàn thành khi còn task con mở hoặc thiếu quyền bắt buộc. | Hoàn thành bị chặn. Phiên vẫn hiệu lực. Không thêm summary. |
| T53 | R12, R15 | E2E + API | Kéo thẻ sang cột khác trong lúc bàn giao, rồi đóng bằng luồng xác nhận riêng. | Kéo thả bị chặn. Thao tác đóng được xác nhận thì thu hồi phiên và lưu lịch sử. |
| T54 | R15 | Store + MCP/API | Người điều phối đưa task từ Chờ duyệt về Đang làm, một lần với agent hợp lệ, một lần không có agent hợp lệ. | Ca đầu `ready` và cần mã mới. Ca sau yêu cầu chọn agent. |
| T55 | R01, R11 | Store + MCP/API | Mở DB fixture phiên bản trước, rồi chạy `start_task` → `update_progress` → `finish_task` cho task chưa bàn giao. | Migration giữ task, plan, event, checklist. Workflow hiện tại chạy theo quyền hiện có. |
| T56 | R01, R05 | MCP/API | Agent B có cả task `ready` được giao và task Cần làm. A cũng hỏi `next_task`. | B được gợi ý tiếp tục đúng task. A không nhận task dành cho B. `start_task` hiển thị chỉ dẫn rõ. |
| T57 | R05, R16 | E2E | Mở thẻ ở mỗi trạng thái, xem lịch sử ở hai tab, xác nhận, sao chép path và nhận SSE. | Nhãn, người phụ trách, path, checklist và sự kiện phản ánh đúng trạng thái hiện hành. |
| T58 | R08, R13, R16 | E2E | Hai tab mở cùng hộp duyệt. Tab 1 xác nhận, tab 2 gửi biểu mẫu cũ. Sau đó giả lập mất mạng và kết nối lại. | Tab 2 thấy xung đột và tải dữ liệu mới. Form lỗi giữ ghi chú để thử lại. Không thêm event trùng. |
| T59 | R14, R16 | E2E | Ghi chú chứa markup nguy hiểm. Thao tác hoàn toàn bằng bàn phím và kiểm tra focus sau khi đóng hộp thoại. | Ghi chú hiển thị an toàn. Điều khiển có nhãn. Focus quay lại nút gọi. Thông báo lỗi/trạng thái được đọc. |
| T60 | R01, R11, R15 | E2E + MCP/API | A và B làm trên hai task khác nhau. Bàn giao task con của A cho C rồi hoàn thành và kiểm tra task cha. | Task của B tiếp tục độc lập. Task con dùng đúng worktree. Quy tắc hoàn thành task cha giữ nguyên. |
| T61 | R03, R13, R16 | E2E | Bấm xác nhận hai lần nhanh, bấm lại sau mất response và thử tiếp tục qua MCP. | Nút hiển thị chờ, chỉ một chuyển trạng thái. B tiếp tục đúng một lần. |
| T62 | R05, R10, R15 | E2E + MCP/API | Duyệt một task bàn giao đã hoàn thành, thử merge theo cài đặt hiện có. | Web thực hiện kiểm tra Git như luồng hiện tại. Lịch sử bàn giao và quyền review của người dùng được giữ. |
| T63 | R04, R08, R12 | Store + Git | Worktree đã mất, người dùng thử hủy để tái cấp quyền rồi đóng có xác nhận. | Tái cấp quyền vẫn cần worktree hợp lệ. Đóng có xác nhận đưa task về `inactive`, giữ đường dẫn đã ghi và lý do. |
| T64 | R10, R15 | Store + MCP/API | Agent có phiên hợp lệ gọi `finish_task` với `done=true`, hoặc board thiếu cột review. Chạy với và thiếu quyền `finish`. | Dùng quyền và cột đích theo workflow hiện tại. Khi thiếu quyền, tác vụ và phiên giữ nguyên. |
| T65 | R11, R15 | MCP/API | Dùng mã cũ trong `inactive` để sửa checklist, chạy `finish_task` mới hoặc chuyển cột. Thử thêm bình luận có quyền. | Chỉ bình luận hợp lệ và replay hoàn thành đúng request ID được xử lý. |
| T66 | R03, R04, R13 | Store | Sinh tập hữu hạn các cặp trạng thái × hành động × vai trò với revision và token hợp lệ hoặc cũ. | Mọi chuyển tiếp ngoài bảng bị từ chối. Đúng một chủ phiên ở `active`. Các trạng thái khác giữ số chủ phiên bằng 0. |
| T67 | R02, R14 | MCP/API | Gửi kiểu dữ liệu sai, mã phiên thiếu độ dài, request ID sai định dạng và revision âm. | Trả lỗi đầu vào hoặc quyền theo hợp đồng. Không phát sinh dữ liệu hoặc tiết lộ bí mật. |
| T68 | R03, R13 | Store + MCP/API | Giữ khóa SQLite quá ngưỡng chờ, sau đó nhả khóa và thử lại yêu cầu xác nhận. | Lần đầu trả lỗi có thể thử lại. Sau khi nhả khóa, đúng một chuyển trạng thái và event. |
| T69 | R04, R13, R16 | E2E + Store | Người nhận mất tư cách agent sau lúc hộp xác nhận được mở. | Lần gửi bị chặn ở server. UI tải lại danh sách và cho chọn agent khác. |
| T70 | R12, R13 | MCP/API | Thử xóa cả dự án hoặc xóa hàng loạt task khi còn phiên đang thực thi. | Chặn trước khi xóa dữ liệu. Task và worktree giữ nguyên. |

## 8. Điều kiện nghiệm thu

- R01–R16 có ít nhất một test và các ca T01–T70 đều có kết quả quan sát được. Các biểu thức “hoặc” trong một hàng được chạy thành ca tham số riêng.
- Chạy `bun run typecheck`, `bun test`, `bun run build:web` và nhóm E2E cho cả hai đường bàn giao. Chạy nhóm Git trên Windows và ít nhất một hệ điều hành dùng symlink.
- Một lần chạy tích hợp phải dùng hai kết nối SQLite hoặc hai request có barrier. Kiểm tra số event, người phụ trách cuối, revision và file trong worktree sau mỗi tranh chấp.
- Fixture Git và SQLite có dữ liệu độc lập cho từng test. Ca thay đổi worktree tạo repo tạm, lưu manifest file/index và chỉ dọn fixture của chính test.
- Khi nghiệm thu thực tế, điều phối viên có thể bàn giao một task còn file dở từ A cho B, B mở đúng worktree và hoàn thành task, rồi người duyệt đọc được toàn bộ lịch sử trên bảng.

### Chạy kiểm thử triển khai

| Phần | Cách chạy |
| --- | --- |
| SQLite, API, chuyển trạng thái, thu hồi phiên và hai tiến trình cạnh tranh | `bun test tests/handoffs.test.ts` |
| MCP, quyền ghi, task con, hoàn thành và request lặp lại | `bun test tests/mcp.test.ts` |
| Worktree thật, HEAD thay đổi, file đã stage và file chưa commit | `bun test tests/git-workflow.test.ts --timeout 40000` |
| Web, bàn phím, focus, SSE hai tab, luồng gián đoạn và bàn giao worktree qua MCP | `bun run test:handoff:browser` |

Test trình duyệt mở Chrome hoặc Edge có sẵn trên Windows. Trên hệ điều hành khác, đặt `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` tới Chromium tương thích hoặc cài Chromium cho Playwright bằng `bunx playwright-core install chromium`. Các bộ test tự tạo project và repo Git tạm của riêng chúng.
