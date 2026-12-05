# Bong bóng hoạt động và cấu hình MCP

## Trải nghiệm

Bảng và màn hình Kế hoạch có một nút **Hoạt động** hình bong bóng ở góc dưới bên phải. Nút mở một bảng nổi, để người dùng xem lịch sử mà vẫn giữ nguyên diện tích làm việc. Bảng nổi dùng màu, kiểu chữ và đường viền hiện có của DuxTea.

| Khu vực | Hành vi |
| --- | --- |
| Nút Hoạt động | Đóng khi vào dự án. Hiện số mục chưa đọc, rút gọn thành `99+` khi vượt 99. Tên truy cập đọc số thật. |
| Bảng nổi | Hiện tối đa 60 hoạt động gần nhất, mới nhất ở trên. Mỗi dòng có người thực hiện, thao tác, mã task nếu có, thời điểm và nguồn. |
| Liên kết task | Dòng có task còn tồn tại mở chi tiết task bằng chuột hoặc bàn phím. Log hệ thống hoặc task đã xóa vẫn đọc được. |
| Đóng bảng nổi | Bấm nút đóng, bấm bên ngoài hoặc nhấn Escape khi đang sử dụng bảng nổi. Đổi dự án đóng bảng nổi và tải đúng lịch sử dự án mới. |
| Màn hình nhỏ | Bảng nổi co theo chiều rộng và chiều cao cửa sổ, chừa vùng an toàn. Phần log cuộn riêng và nút đóng luôn thấy được. |
| MCP | Tập trung endpoint, cấu hình agent, tình trạng kết nối và ba bước chẩn đoán trong **Cài đặt → Kết nối MCP**. |

## Quy tắc chưa đọc

1. Mốc đã đọc lưu theo project trong trình duyệt. Khi vào một project lần đầu, các log có sẵn là mốc ban đầu.
2. Khi bảng nổi đóng hoặc tab trình duyệt bị ẩn, log mới tăng số chưa đọc. Tính số bản ghi của đúng project trong SQLite để các log ở dự án khác không làm tăng đếm.
3. Khi mở bảng nổi trong tab đang hiển thị, badge về 0. Các log chưa đọc tại lúc mở được tô nền, viền và gắn nhãn **Mới** đến khi đóng bảng nổi. Các log đến khi người dùng đang xem được đánh dấu đã đọc ngay.
4. Tải lại trang, chuyển dự án và kết nối SSE lại giữ đúng mốc đã đọc. Hai tab cùng trình duyệt chia sẻ mốc theo project. Phản hồi cũ của một dự án không áp dụng lên dự án mới.

## Kiểm thử nghiệm thu

| ID | Kịch bản | Kết quả |
| --- | --- | --- |
| A01 | Mở dự án lần đầu có lịch sử | Bảng nổi đóng và lịch sử có thể đọc ngay. Badge chưa đọc bắt đầu từ 0. |
| A02 | Thêm vài log vào dự án hiện tại và xen log từ dự án khác | Badge chỉ đếm log của dự án hiện tại. |
| A03 | Thêm hơn 99 log khi bảng nổi đóng | Badge hiện `99+`, tên truy cập có số thật. Bảng nổi vẫn giới hạn 60 dòng. |
| A04 | Mở bảng nổi, tiếp tục nhận log và đóng lại | Badge về 0 khi đọc. Log phát sinh sau khi đóng được tính mới. |
| A05 | Tải lại, đổi qua lại hai dự án, hoặc mất rồi kết nối SSE lại | Từng dự án giữ đúng mốc đã đọc và đọc bù log lỡ nhận. |
| A06 | Mở cùng dự án ở hai tab rồi đọc ở một tab | Tab còn lại cập nhật mốc và số chưa đọc. |
| A07 | Dùng bàn phím để mở, đóng và vào chi tiết task từ log | Các điều khiển nhận focus, Escape đóng bảng nổi, dòng log mở đúng task. |
| A08 | Kiểm tra ở kích thước desktop và di động | Bong bóng nổi không chiếm một cột của bảng. Nội dung vừa viewport và cuộn được. |
| A09 | Vào **Cài đặt → Kết nối MCP** với dự án có và không có agent | Hiện đúng endpoint theo project, tình trạng agent và phần kiểm tra kết nối. |
| A10 | Mở bong bóng có log chưa đọc, nhận log mới rồi đóng và mở lại | Log chưa đọc lúc mở có nhãn **Mới**. Log đến trong lúc đang xem và các log đã đọc ở lần mở lại hiển thị bình thường. |

Chạy kiểm thử API bằng `bun test tests/api.test.ts` và kiểm thử Chrome bằng `bun run test:activity:browser`.
