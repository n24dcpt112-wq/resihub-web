# Hướng dẫn thay file ResiHub đã cập nhật

## Các file cần thay thế

Chép các file trong ZIP vào đúng vị trí của dự án hiện tại và chọn ghi đè:

1. `client/src/App.jsx`
2. `client/src/style.css`
3. `server/src/index.js`
4. `server/src/auth.js`
5. `server/sql/schema.sql`
6. `server/.env.example` (chỉ là file mẫu, không phải file cấu hình đang chạy)
7. `CHANGELOG_REVIEW.md`

Không cần thay `server/.env`, `client/.env`, hoặc nhập lại mật khẩu database.

## Database

Khi backend khởi động, `server/src/index.js` tự kiểm tra và bổ sung các cột cần thiết cho quy trình phân công sự cố/nghiệm thu và tạo bảng `invoice_items`. Các hóa đơn cũ chưa có dòng chi tiết sẽ được tạo dòng mô tả theo tên hóa đơn và tổng tiền.

Tài khoản database trên Render/TiDB cần quyền `ALTER TABLE` và `CREATE TABLE`. Nếu log Render báo `migration failed` hoặc `access denied`, dừng deploy và gửi nguyên phần log lỗi để xử lý; không xóa database.

`server/sql/schema.sql` là cấu trúc dùng cho database mới. Không chạy lại toàn bộ file này trên database đang có dữ liệu nếu chưa sao lưu.

## Đẩy lên GitHub

Sau khi chép đè file:

1. Mở terminal tại thư mục gốc dự án.
2. Chạy `git status` để xem file thay đổi.
3. Chạy `git add client/src/App.jsx client/src/style.css server/src/index.js server/src/auth.js server/sql/schema.sql server/.env.example CHANGELOG_REVIEW.md`
4. Chạy `git commit -m "Complete ResiHub workflow fixes"`
5. Chạy `git push origin main`

Render sẽ tự deploy nếu đã bật Auto-Deploy.

## Lưu ý bảo mật và triển khai

- Không đưa `.env`, mật khẩu database, JWT secret hoặc file bí mật lên GitHub. Chỉ cấu hình các giá trị đó trong Environment của Render.
- OTP hiện là mô phỏng: mã hiển thị trên giao diện, chưa gửi email/SMS thật.
- Thanh toán QR/MoMo/VNPay hiện là mô phỏng, chưa kết nối ngân hàng.
- Ảnh upload lưu ở thư mục `server/uploads`; filesystem mặc định của Render có thể bị làm mới khi deploy/restart. Muốn lưu ảnh lâu dài cần persistent disk hoặc dịch vụ lưu trữ ảnh.
- Đã kiểm tra cú pháp backend và JSX. Chưa chạy test tích hợp với database thật; cần kiểm tra Render Logs sau deploy.
