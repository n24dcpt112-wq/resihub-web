# Ghi chú rà soát bản cập nhật ResiHub

## Đã cập nhật trong bản này
- Trang mở đầu có lựa chọn vai trò, sau đó điều hướng sang đăng nhập/đăng ký.
- Bỏ điền sẵn tài khoản/mật khẩu demo trong ô đăng nhập; bổ sung kiểm tra phiên JWT khi tải lại trang.
- Đăng ký cho phép dùng email hoặc số điện thoại; schema MySQL cho phép email NULL.
- Bổ sung luồng trạng thái phản ánh: tiếp nhận, đang xử lý, chờ nghiệm thu, hoàn thành; yêu cầu ảnh sau xử lý trước khi gửi nghiệm thu; ghi nhật ký và kiểm tra quyền xem nhật ký.
- Bổ sung màn ghi chỉ số điện/nước, lưu lượng tiêu thụ theo kỳ và tính tiền điện/nước khi tạo hóa đơn; hóa đơn chỉ tạo cho căn hộ đang sử dụng và bỏ qua căn hộ thiếu chỉ số.
- Bổ sung báo cáo chi phí phát sinh của kỹ thuật viên và màn Ban quản lý duyệt/từ chối.
- Bổ sung tạo/ngừng áp dụng danh mục phí; vô hiệu hóa tài khoản có kiểm tra công nợ; xóa căn hộ có kiểm tra cư dân/công nợ; xóa thông báo và tiện ích.
- Bổ sung xuất CSV danh sách cư dân, hóa đơn và lịch sử thanh toán theo đúng quyền xem; người dùng có thể mở bằng Excel.
- Bổ sung OTP mô phỏng cho đăng ký: tạo mã 6 chữ số, thời hạn 5 phút, giới hạn số lần nhập; xác thực xong mới được gửi đăng ký.
- Chi phí sự cố được Ban quản lý duyệt sẽ tự động đưa vào hóa đơn kỳ tiếp theo một lần, tránh ghi nhận trùng.
- Health check kiểm tra kết nối MySQL; yêu cầu JWT_SECRET tối thiểu 32 ký tự; giới hạn kiểu/kích thước ảnh.
- Cập nhật tài liệu deploy; loại bỏ file cấu hình kết nối DB cục bộ và `.env` khỏi bản đóng gói.

## Kiểm tra đã chạy
- `node --check` cho toàn bộ file JavaScript backend: đạt.
- TypeScript transpile/parser cho `App.jsx` và `main.jsx` với JSX React: không có lỗi cú pháp.
- Backend khởi động được với cấu hình kiểm thử; `/api/health` trả `503` đúng khi MySQL không kết nối được.

## Các phần vẫn cần dịch vụ ngoài hoặc kiểm thử bổ sung
- Chưa thể xác nhận build Vite production trong môi trường đóng gói này: cài dependency bị timeout, không có binary Vite hoàn chỉnh.
- OTP đã có luồng mô phỏng trong ứng dụng; mã demo hiển thị ngay trên giao diện, chỉ lưu trong bộ nhớ backend và sẽ mất khi máy chủ khởi động lại. Không gửi email/SMS thật. Email/SMS/push, cổng VNPay/MoMo/ngân hàng, xác nhận webhook và lưu ảnh bền vững cần tài khoản/khóa dịch vụ bên ngoài.
- Chưa hoàn thiện xuất PDF, nhập Excel trực tiếp, hẹn giờ thông báo và tự động gửi email/SMS/push. CSV có thể mở bằng Excel; thanh toán, OTP và thông báo là mô phỏng trong phạm vi đồ án.
- Chưa có database MySQL được cấp trong môi trường kiểm thử này nên chưa chạy được test tích hợp end-to-end trên dữ liệu thật.

## Cập nhật giao diện theo bộ Figma (19/12/2026)
- Chuẩn hóa bảng màu theo Design System: Navy `#183B5B`, Blue `#286AA8`, Background `#F5F7FA`, Surface `#FFFFFF`, Text `#243447`, Muted `#64748B`, Border `#E2E8F0`; chuyển kiểu chữ sang Inter.
- Đồng bộ thanh điều hướng, trạng thái đang chọn, header, tiêu đề trang, thẻ thống kê, panel, bảng dữ liệu, biểu mẫu, nút và nhãn trạng thái.
- Thiết kế lại màn hình truy cập đầu tiên thành trang chào mừng với banner khu dân cư, minh họa tòa nhà và ba lựa chọn vai trò; tách bố cục đăng nhập và đăng ký.
- Tối ưu lại khoảng cách và kích thước thành phần cho desktop/tablet/mobile; bảng dữ liệu có vùng cuộn ngang trên màn hình nhỏ.
- Lưu ý kiểm thử: JSX và CSS đã qua kiểm tra cú pháp. Không thể xác nhận pixel-perfect hoặc kiểm tra trực quan trên trình duyệt trong môi trường này vì cài đặt dependency của Vite bị timeout; cần chạy `npm ci` và `npm run build` sau khi tải ZIP về.

## Bổ sung hoàn thiện giao diện và thao tác (bản rà soát tiếp theo)
- Bổ sung thao tác tạo nhân viên kỹ thuật ngay trong mục Quản lý nhân sự; vai trò được gán cố định là `technician` để tránh tạo nhầm loại tài khoản.
- Bổ sung chức năng in từng hóa đơn và lưu thành PDF thông qua hộp thoại in của trình duyệt (không cần thư viện hay dịch vụ PDF ngoài).
- Giữ lại bảng màu, bố cục và responsive đã chuẩn hóa theo bộ màn hình Figma đã cung cấp.
- Kiểm tra cú pháp JSX bằng TypeScript transpile và cú pháp JavaScript backend bằng `node --check`.
- Giới hạn kiểm thử: không có MySQL đang chạy trong môi trường đóng gói; lệnh `npm ci` bị timeout nên chưa thể chạy Vite production build hoặc kiểm thử end-to-end. Không cam kết đây là bản production đã được nghiệm thu.
