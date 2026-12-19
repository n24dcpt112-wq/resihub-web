# ResiHub – triển khai trực tuyến

Người dùng cuối truy cập bằng trình duyệt, không cần cài phần mềm. Hạ tầng đề xuất:
- Frontend: Vercel (React + Vite, thư mục `client`).
- Backend: Render Web Service (Node + Express, thư mục `server`).
- Database: Railway MySQL.
- Mã nguồn: GitHub.

## 1. Chuẩn bị MySQL

1. Tạo MySQL service trên Railway.
2. Chạy toàn bộ `server/sql/schema.sql` trên database đích. Script tạo/cập nhật các bảng người dùng, căn hộ, phí, hóa đơn, thanh toán, sự cố, thông báo, tiện ích, chỉ số điện/nước và chi phí phát sinh.
3. Chạy `npm run seed` trong thư mục `server` một lần để tạo dữ liệu demo.

## 2. Deploy backend trên Render

- Root Directory: `server`
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/api/health`

Environment Variables:

```env
CLIENT_URL=https://<ten-frontend>.vercel.app
DB_HOST=<MySQL host Railway>
DB_PORT=<MySQL port Railway>
DB_USER=<MySQL user Railway>
DB_PASSWORD=<MySQL password Railway>
DB_NAME=<database Railway>
JWT_SECRET=<chuoi-ngau-nhien-dai-toi-thieu-32-ky-tu>
```

Render tự cấp `PORT`. `CLIENT_URL` hỗ trợ nhiều origin, phân cách bằng dấu phẩy. Health check kiểm tra cả kết nối database. Nếu thiếu `JWT_SECRET` hoặc chuỗi ngắn hơn 32 ký tự, backend sẽ không khởi động.

## 3. Deploy frontend trên Vercel

- Root Directory: `client`
- Framework Preset: Vite
- Build Command: `npm run build`
- Output Directory: `dist`

Environment Variables:

```env
VITE_API_URL=https://<ten-backend>.onrender.com/api
VITE_API_ORIGIN=https://<ten-backend>.onrender.com
```

Sau khi thay đổi biến môi trường frontend, cần redeploy.

## 4. Bảo mật và giới hạn triển khai

- Không commit `.env`, mật khẩu database hoặc JWT secret lên GitHub.
- File ZIP gốc từng chứa file `.env`; hãy đổi mật khẩu database và tạo JWT secret mới trước khi triển khai.
- Thanh toán hiện là mô phỏng; cần tài khoản merchant và webhook xác thực của VNPay/MoMo/ngân hàng để làm giao dịch thật.
- OTP đăng ký hiện là mô phỏng: mã 6 chữ số hiển thị trên màn hình để trình diễn, có hạn 5 phút và lưu trong bộ nhớ backend. Không dùng cơ chế này để xác minh danh tính thật. Email/SMS và push notification chưa kết nối nhà cung cấp.
- Ảnh lưu trong `server/uploads` có thể mất trên filesystem tạm. Cần object storage (Cloudinary/S3) hoặc persistent disk.
- Bật HTTPS, sao lưu database, cấu hình CORS đúng domain, kiểm thử phân quyền và tải trước khi sử dụng dữ liệu cư dân thật.
