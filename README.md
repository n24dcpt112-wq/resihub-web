# ResiHub – Website quản lý chung cư và khu dân cư

Dự án full-stack dùng React + Vite, Node.js + Express REST API, MySQL và JWT. Hệ thống có ba vai trò: Cư dân, Nhân viên kỹ thuật và Ban quản lý; giao diện hỗ trợ desktop, tablet và điện thoại.

## 1. Chạy dự án

Yêu cầu Node.js 20+ và MySQL 8+.

### Backend

```bash
cd server
npm install
```

Tạo database MySQL, chạy toàn bộ `sql/schema.sql`, sao chép `.env.example` thành `.env` rồi điền thông tin kết nối:

```bash
npm run seed
npm run dev
```

API mặc định chạy tại `http://localhost:4000`; kiểm tra `/api/health` để xem trạng thái kết nối database.

### Frontend

Mở terminal khác:

```bash
cd client
npm install
```

Sao chép `.env.example` thành `.env` nếu cần đổi địa chỉ API. Chạy:

```bash
npm run dev
```

Truy cập địa chỉ Vite hiển thị trong terminal.

## 2. Tài khoản demo

Sau khi chạy `npm run seed`:

| Vai trò | Tài khoản | Mật khẩu |
|---|---|---|
| Ban quản lý | `admin@resihub.vn` | `Admin@123` |
| Nhân viên kỹ thuật | `kythuat@resihub.vn` | `Tech@123` |
| Cư dân | `cudan@resihub.vn` | `Resident@123` |

Đổi mật khẩu demo trước khi đưa hệ thống ra Internet.

## 3. Chức năng đã có trong mã nguồn

- Đăng nhập JWT, đăng ký cư dân chờ duyệt, khóa đăng nhập sau nhiều lần sai và đổi mật khẩu.
- Ban quản lý: tổng quan, duyệt/vô hiệu hóa tài khoản, quản lý cư dân và căn hộ, danh mục phí, tạo hóa đơn, theo dõi thanh toán, tiếp nhận/từ chối/phân công phản ánh, nghiệm thu, thông báo, tiện ích, thu chi và báo cáo.
- Nhân viên kỹ thuật: xem công việc được giao, cập nhật tiến độ, gửi kết quả kèm ảnh nghiệm thu, ghi chỉ số điện/nước, gửi báo cáo chi phí phát sinh.
- Cư dân: xem hồ sơ/căn hộ, hóa đơn, thanh toán mô phỏng, lịch sử giao dịch, gửi/theo dõi/hủy phản ánh, đánh giá sau nghiệm thu, xem tiện ích và thông báo.
- Tạo hóa đơn theo kỳ; khoản điện/nước tính từ chỉ số đã ghi nhận, khoản phí theo diện tích được nhân với diện tích căn hộ.
- Dữ liệu nghiệp vụ được lưu trong MySQL; API giới hạn quyền theo vai trò.

## 4. Giới hạn cần biết

Đây là bản đồ án/demo có các luồng nghiệp vụ hoạt động với dữ liệu MySQL, chưa phải hệ thống vận hành thương mại hoàn chỉnh:

- OTP đăng ký có mô phỏng: mã 6 số hiển thị trực tiếp để trình diễn, hiệu lực 5 phút; không gửi email/SMS thật và không dùng xác minh danh tính thực tế. Đăng ký sau xác thực vẫn chờ Ban quản lý duyệt.
- VNPay/MoMo/ngân hàng chưa tích hợp. Nút thanh toán hiện là mô phỏng, không xác nhận tiền vào tài khoản; QR minh họa không phải giao dịch thật.
- Ảnh hiện lưu trong `server/uploads`; dịch vụ hosting có thể xóa file khi deploy/restart. Cần Cloudinary/S3 hoặc persistent disk để lưu ảnh bền vững.
- Chưa có xuất PDF, nhập danh sách cư dân từ Excel và lịch gửi thông báo tự động. CSV mở được bằng Excel; OTP hiện là mô phỏng, không phải xác minh thật.
- Chi phí sự cố được duyệt sẽ được cộng vào hóa đơn kỳ tiếp theo một lần; cần đối chiếu chính sách thu phí thực tế trước khi vận hành.

Không sử dụng dữ liệu cư dân thật trước khi hoàn tất kiểm thử bảo mật, sao lưu, lưu trữ file bền vững và tích hợp các dịch vụ bên ngoài cần thiết.
