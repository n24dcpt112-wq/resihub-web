import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dotenv from "dotenv";
import { query, pool } from "./db.js";
import { auth, allow, signToken } from "./auth.js";
dotenv.config();
const app = express();
app.set("trust proxy", 1);
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
  throw new Error("JWT_SECRET phải được cấu hình và có ít nhất 32 ký tự.");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin))
        return callback(null, true);
      return callback(new Error("Origin not allowed by CORS"));
    },
  }),
);
app.use(express.json({ limit: "2mb" }));
const uploadDir = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
app.use(
  "/uploads",
  express.static(uploadDir, { fallthrough: false, maxAge: "1d" }),
);
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, max: 80 }));
// OTP mô phỏng: mã chỉ tồn tại trong bộ nhớ máy chủ và không gửi SMS/email thật.
const demoOtps = new Map(),
  verifiedOtpTickets = new Map();
// Thêm trạng thái "Đã tiếp nhận" cho database đã có
query(
  "ALTER TABLE issues MODIFY status ENUM('pending','received','assigned','processing','pending_review','completed','rejected','cancelled') DEFAULT 'pending'",
).catch(console.error);
app.patch("/api/issues/:id/receive", allow("manager"), async (req, res) => {
  try {
    const r = await query(
      "UPDATE issues SET status='received' WHERE id=? AND status='pending'",
      [req.params.id],
    );
    if (!r.affectedRows)
      return res
        .status(409)
        .json({ message: "Phản ánh không còn chờ tiếp nhận." });
    await query(
      "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,'pending','received','Ban quản lý đã tiếp nhận.')",
      [req.params.id, req.user.id],
    );
    res.json({ message: "Đã tiếp nhận phản ánh." });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Lỗi máy chủ." });
  }
});
// Chi phí khu vực chung: ghi vào khoản chi, không lập hóa đơn cho căn hộ
app.patch("/api/issue-costs/:id/common", allow("manager"), async (req, res) => {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [r] = await c.query(
      "UPDATE issue_costs SET description=CONCAT('[KHU CHUNG] ',COALESCE(description,'')) WHERE id=? AND applied_invoice_id IS NULL AND COALESCE(description,'') NOT LIKE '[TỪ CHỐI]%' AND COALESCE(description,'') NOT LIKE '[KHU CHUNG]%'",
      [req.params.id],
    );
    if (!r.affectedRows) {
      await c.rollback();
      return res.status(409).json({ message: "Báo cáo này đã được xử lý." });
    }
    await c.query(
      "INSERT INTO expenses(title,category,amount,incurred_at,status,created_by,approved_by,approved_at) SELECT CONCAT('Khu vực chung, sự cố #',issue_id),'Bảo trì/sửa chữa',amount,CURDATE(),'approved',?,?,NOW() FROM issue_costs WHERE id=?",
      [req.user.id, req.user.id, req.params.id],
    );
    await c.commit();
    res.json({ message: "Đã ghi vào khoản chi khu vực chung." });
  } catch (e) {
    await c.rollback();
    console.error(e);
    res.status(500).json({ message: "Lỗi máy chủ." });
  } finally {
    c.release();
  }
});

// Tự chuyển hóa đơn quá hạn
app.use(
  ["/api/invoices", "/api/summary", "/api/reports"],
  async (req, res, next) => {
    try {
      await query(
        "UPDATE invoices SET status='overdue' WHERE status='unpaid' AND due_date<CURDATE()",
      );
    } catch (e) {
      console.error(e);
    }
    next();
  },
);
// Không xử lý phản ánh đã đóng
app.patch("/api/issues/:id/status", async (req, res, next) => {
  try {
    const [i] = await query("SELECT status FROM issues WHERE id=?", [
      req.params.id,
    ]);
    if (["completed", "cancelled"].includes(i?.status))
      return res
        .status(409)
        .json({ message: "Phản ánh đã hoàn thành hoặc đã hủy." });
    next();
  } catch (e) {
    res.status(500).json({ message: "Lỗi máy chủ." });
  }
});
// Kiểm tra số điện thoại và độ mạnh mật khẩu
const validate = (req, res, next) => {
  const { phone, password, new_password } = req.body || {},
    pw = new_password || password;
  if (phone && !/^0\d{9}$/.test(phone))
    return res
      .status(400)
      .json({ message: "Số điện thoại gồm 10 số, bắt đầu bằng 0." });
  if (pw && !/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(pw))
    return res
      .status(400)
      .json({ message: "Mật khẩu từ 8 ký tự, có cả chữ và số." });
  next();
};
app.post("/api/users", validate);
app.put("/api/users/:id", validate);
app.post("/api/auth/change-password", validate);

// Tài khoản cư dân chỉ do Ban quản lý tạo (POST /api/users)
app.use(["/api/auth/register", "/api/auth/otp"], (req, res) =>
  res.status(403).json({ message: "Tài khoản cư dân do Ban quản lý cấp." }),
);

app.post("/api/auth/otp/request", async (req, res) => {
  const destination = String(req.body.destination || "")
    .trim()
    .toLowerCase();
  if (destination.length < 5)
    return res
      .status(400)
      .json({ message: "Nhập email hoặc số điện thoại hợp lệ." });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  demoOtps.set(destination, {
    code,
    expires: Date.now() + 5 * 60 * 1000,
    attempts: 0,
  });
  res.json({
    message: "Đã tạo mã OTP mô phỏng. Mã có hiệu lực trong 5 phút.",
    demo_code: code,
    expires_in: 300,
  });
});
app.post("/api/auth/otp/verify", async (req, res) => {
  const destination = String(req.body.destination || "")
      .trim()
      .toLowerCase(),
    code = String(req.body.code || "").trim();
  const item = demoOtps.get(destination);
  if (!item || item.expires < Date.now()) {
    demoOtps.delete(destination);
    return res
      .status(400)
      .json({ message: "Mã OTP đã hết hạn hoặc chưa được tạo." });
  }
  item.attempts++;
  if (item.attempts > 5) {
    demoOtps.delete(destination);
    return res.status(429).json({
      message: "Bạn đã nhập sai OTP quá số lần cho phép. Hãy yêu cầu mã mới.",
    });
  }
  if (code !== item.code)
    return res.status(400).json({ message: "Mã OTP không chính xác." });
  demoOtps.delete(destination);
  const ticket = crypto.randomBytes(24).toString("hex");
  verifiedOtpTickets.set(ticket, {
    destination,
    expires: Date.now() + 10 * 60 * 1000,
  });
  res.json({ message: "Xác thực OTP thành công.", otp_ticket: ticket });
});
const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const ext =
      file.mimetype === "image/png"
        ? ".png"
        : file.mimetype === "image/webp"
          ? ".webp"
          : ".jpg";
    cb(null, Date.now() + "-" + crypto.randomBytes(8).toString("hex") + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype))
      return cb(new Error("Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP."));
    cb(null, true);
  },
});
const safeUser = (u) =>
  u
    ? {
        id: u.id,
        full_name: u.full_name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        status: u.status,
        apartment_id: u.apartment_id,
      }
    : null;
const fail = (res, e) => {
  console.error("[ResiHub API]", e);
  if (e?.code === "ER_DUP_ENTRY")
    return res.status(409).json({
      message:
        "Dữ liệu đã tồn tại. Vui lòng kiểm tra mã, email hoặc số điện thoại.",
    });
  if (["ER_NO_REFERENCED_ROW_2", "ER_ROW_IS_REFERENCED_2"].includes(e?.code))
    return res.status(409).json({
      message:
        "Không thể thực hiện vì dữ liệu đang được liên kết với mục khác.",
    });
  res.status(500).json({
    message: "Có lỗi máy chủ. Vui lòng thử lại hoặc kiểm tra nhật ký máy chủ.",
  });
};
const csvCell = (value) =>
  '\"' + String(value ?? "").replace(/\"/g, '\"\"') + '\"';
const sendCsv = (res, filename, headers, rows) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=\"${filename}\"`);
  res.send(
    "\uFEFF" +
      [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n"),
  );
};
app.get("/api/export/residents", allow("manager"), async (req, res) => {
  try {
    const rows = await query(
      `SELECT u.full_name,u.email,u.phone,a.code apartment_code,u.status,u.created_at FROM users u LEFT JOIN apartments a ON a.id=u.apartment_id WHERE u.role='resident' ORDER BY u.id`,
    );
    sendCsv(
      res,
      "danh-sach-cu-dan.csv",
      ["Họ tên", "Email", "Điện thoại", "Căn hộ", "Trạng thái", "Ngày tạo"],
      rows.map((x) => [
        x.full_name,
        x.email,
        x.phone,
        x.apartment_code,
        x.status,
        x.created_at,
      ]),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/export/invoices", auth, async (req, res) => {
  try {
    let sql =
      "SELECT CONCAT('INV-',LPAD(i.id,5,'0')) invoice_code,a.code apartment_code,i.title period,i.amount,i.due_date,i.status FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
    let params = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE i.apartment_id=?";
      params = [u.apartment_id || 0];
    } else if (req.user.role !== "manager")
      return res.status(403).json({ message: "Không có quyền xuất hóa đơn." });
    sql += " ORDER BY i.id DESC";
    const rows = await query(sql, params);
    sendCsv(
      res,
      "danh-sach-hoa-don.csv",
      ["Mã hóa đơn", "Căn hộ", "Kỳ", "Số tiền", "Hạn thanh toán", "Trạng thái"],
      rows.map((x) => [
        x.invoice_code,
        x.apartment_code,
        x.period,
        x.amount,
        x.due_date,
        x.status,
      ]),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/export/payments", auth, async (req, res) => {
  try {
    let sql =
      "SELECT p.transaction_code,CONCAT('INV-',LPAD(i.id,5,'0')) invoice_code,a.code apartment_code,p.amount,p.payment_method method,'success' status,p.paid_at FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
    let params = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE a.id=?";
      params = [u.apartment_id || 0];
    } else if (req.user.role !== "manager")
      return res
        .status(403)
        .json({ message: "Không có quyền xuất giao dịch." });
    sql += " ORDER BY p.id DESC";
    const rows = await query(sql, params);
    sendCsv(
      res,
      "lich-su-thanh-toan.csv",
      [
        "Mã giao dịch",
        "Mã hóa đơn",
        "Căn hộ",
        "Số tiền",
        "Phương thức",
        "Trạng thái",
        "Thời gian",
      ],
      rows.map((x) => [
        x.transaction_code,
        x.invoice_code,
        x.apartment_code,
        x.amount,
        x.method,
        x.status,
        x.paid_at,
      ]),
    );
  } catch (e) {
    fail(res, e);
  }
});

app.get("/api/health", async (req, res) => {
  try {
    await query("SELECT 1");
    res.json({ ok: true, service: "ResiHub API", database: "connected" });
  } catch (e) {
    res
      .status(503)
      .json({ ok: false, service: "ResiHub API", database: "unavailable" });
  }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const full_name = String(req.body.full_name || "").trim(),
      email =
        String(req.body.email || "")
          .trim()
          .toLowerCase() || null,
      phone = String(req.body.phone || "").trim() || null,
      password = String(req.body.password || ""),
      apartment_code = String(req.body.apartment_code || "").trim();
    const otpTicket = String(req.body.otp_ticket || ""),
      verified = verifiedOtpTickets.get(otpTicket),
      contact = (email || phone || "").toLowerCase();
    if (
      !verified ||
      verified.expires < Date.now() ||
      verified.destination !== contact
    )
      return res.status(400).json({
        message:
          "Vui lòng xác thực OTP cho đúng email hoặc số điện thoại trước khi đăng ký.",
      });
    verifiedOtpTickets.delete(otpTicket);
    if (!full_name || !email || !phone || !password || password.length < 8)
      return res.status(400).json({
        message:
          "Vui lòng nhập đầy đủ họ tên, email, số điện thoại và mật khẩu tối thiểu 8 ký tự.",
      });
    const dup = await query(
      "SELECT id FROM users WHERE (? IS NOT NULL AND email=?) OR (? IS NOT NULL AND phone=?)",
      [email, email, phone, phone],
    );
    if (dup.length)
      return res
        .status(409)
        .json({ message: "Email hoặc số điện thoại đã được sử dụng." });
    const apt = apartment_code
      ? await query("SELECT id FROM apartments WHERE code=?", [apartment_code])
      : [];
    if (apartment_code && !apt.length)
      return res.status(400).json({ message: "Không tìm thấy mã căn hộ." });
    const hash = await bcrypt.hash(password, 12);
    const result = await query(
      "INSERT INTO users(full_name,email,phone,password_hash,role,status,apartment_id) VALUES(?,?,?,?,'resident','pending',?)",
      [full_name, email || null, phone || null, hash, apt[0]?.id || null],
    );
    res.status(201).json({
      message: "Đăng ký thành công. Tài khoản đang chờ Ban quản lý phê duyệt.",
      user_id: result.insertId,
    });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/auth/login", async (req, res) => {
  try {
    const identity = String(req.body.identity || "")
        .trim()
        .toLowerCase(),
      password = String(req.body.password || "");
    const rows = await query(
      "SELECT * FROM users WHERE email=? OR phone=? LIMIT 1",
      [identity, identity],
    );
    const u = rows[0];
    if (!u)
      return res
        .status(401)
        .json({ message: "Thông tin đăng nhập không chính xác." });
    if (u.locked_until && new Date(u.locked_until) > new Date())
      return res.status(423).json({
        message:
          "Tài khoản tạm khóa đến " +
          new Date(u.locked_until).toLocaleTimeString("vi-VN"),
      });
    const ok = await bcrypt.compare(password || "", u.password_hash);
    if (!ok) {
      const n = Number(u.failed_logins || 0) + 1;
      await query(
        "UPDATE users SET failed_logins=?,locked_until=? WHERE id=?",
        [n, n >= 5 ? new Date(Date.now() + 15 * 60000) : null, u.id],
      );
      return res.status(401).json({
        message:
          n >= 5
            ? "Sai quá 5 lần. Tài khoản bị khóa 15 phút."
            : "Email/SĐT hoặc mật khẩu không đúng.",
      });
    }
    if (u.status !== "active")
      return res.status(403).json({
        message:
          u.status === "pending"
            ? "Tài khoản đang chờ Ban quản lý phê duyệt."
            : "Tài khoản chưa được phép hoạt động.",
      });
    await query(
      "UPDATE users SET failed_logins=0,locked_until=NULL WHERE id=?",
      [u.id],
    );
    res.json({ token: signToken(u), user: safeUser(u) });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/auth/me", auth, async (req, res) => {
  try {
    const u = (await query("SELECT * FROM users WHERE id=?", [req.user.id]))[0];
    if (!u)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    res.json({ user: safeUser(u) });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/auth/change-password", auth, async (req, res) => {
  try {
    const { old_password, new_password } = req.body;
    const u = (await query("SELECT * FROM users WHERE id=?", [req.user.id]))[0];
    if (!(await bcrypt.compare(old_password, u.password_hash)))
      return res.status(400).json({ message: "Mật khẩu hiện tại không đúng." });
    if (!new_password || new_password.length < 8)
      return res.status(400).json({ message: "Mật khẩu mới phải từ 8 ký tự." });
    await query("UPDATE users SET password_hash=? WHERE id=?", [
      await bcrypt.hash(new_password, 12),
      u.id,
    ]);
    res.json({ message: "Đổi mật khẩu thành công." });
  } catch (e) {
    fail(res, e);
  }
});

app.use("/api", auth);
app.get("/api/summary", auth, async (req, res) => {
  try {
    const role = req.user.role,
      id = req.user.id;
    if (role === "resident") {
      const u = (
        await query(
          "SELECT u.*,a.code,a.building,a.floor_no,a.area FROM users u LEFT JOIN apartments a ON a.id=u.apartment_id WHERE u.id=?",
          [id],
        )
      )[0];
      const inv = (
        await query(
          "SELECT COUNT(*) total,SUM(status='unpaid') unpaid,COALESCE(SUM(CASE WHEN status IN ('unpaid','overdue') THEN amount ELSE 0 END),0) debt FROM invoices WHERE apartment_id=?",
          [u?.apartment_id || 0],
        )
      )[0];
      const issues = (
        await query(
          "SELECT COUNT(*) total,SUM(status IN ('received','assigned','processing','pending_review')) open FROM issues WHERE user_id=?",
          [id],
        )
      )[0];
      return res.json({
        user: safeUser(u),
        apartment: u?.code
          ? {
              code: u.code,
              building: u.building,
              floor_no: u.floor_no,
              area: u.area,
            }
          : null,
        members: await query(
          "SELECT id,full_name,phone,email FROM users WHERE apartment_id=? AND status='active' ORDER BY id",
          [u?.apartment_id || 0],
        ),
        invoices: inv,
        issues,
        recentIssues: await query(
          "SELECT id,COALESCE(category,title) category,location,status,created_at FROM issues WHERE user_id=? ORDER BY id DESC LIMIT 4",
          [id],
        ),
        announcements: await query(
          "SELECT a.*,(r.id IS NOT NULL) is_read FROM announcements a LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=? WHERE a.status='published' ORDER BY a.id DESC LIMIT 5",
          [id],
        ),
      });
    }
    if (role === "technician")
      return res.json({
        issues: await query(
          "SELECT i.*,CONCAT('SC-',i.id) issue_code,COALESCE(i.category,i.title) category,COALESCE(i.location,a.code) location,a.code apartment_code,u.full_name resident_name FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id WHERE i.technician_id=? AND i.status IN ('assigned','processing','pending_review','completed') ORDER BY i.id DESC",
          [id],
        ),
      });
    const [residents, apartments, unpaid, paid, issues, staff] =
      await Promise.all([
        query(
          "SELECT COUNT(*) n FROM users WHERE role='resident' AND status='active'",
        ),
        query("SELECT COUNT(*) n FROM apartments"),
        query(
          "SELECT COALESCE(SUM(amount),0) n FROM invoices WHERE status IN ('unpaid','overdue')",
        ),
        query("SELECT COALESCE(SUM(amount),0) n FROM payments"),
        query("SELECT status,COUNT(*) n FROM issues GROUP BY status"),
        query(
          "SELECT COUNT(*) n FROM users WHERE role='technician' AND status='active'",
        ),
      ]);
    res.json({
      residents: residents[0].n,
      apartments: apartments[0].n,
      unpaid: unpaid[0].n,
      paid: paid[0].n,
      issues,
      staff: staff[0].n,
      latestIssues: await query(
        "SELECT i.id,CONCAT('SC-',i.id) issue_code,i.title category,i.status,i.priority,u.full_name resident FROM issues i JOIN users u ON u.id=i.user_id ORDER BY i.id DESC LIMIT 6",
      ),
      latestPayments: await query(
        "SELECT p.amount,p.payment_method method,p.paid_at,i.title invoice_code FROM payments p JOIN invoices i ON i.id=p.invoice_id ORDER BY p.id DESC LIMIT 5",
      ),
    });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/users", allow("manager"), async (req, res) => {
  try {
    // Tách danh sách cư dân và nhân sự theo nhóm vai trò.
    const group = String(
      req.query.group || req.query.role || "all",
    ).toLowerCase();
    let where = "";
    if (group === "resident" || group === "residents")
      where = "WHERE u.role='resident'";
    else if (group === "staff" || group === "employees")
      where = "WHERE u.role IN ('manager','technician')";
    else if (group === "technician" || group === "technicians")
      where = "WHERE u.role='technician'";
    const rows = await query(
      `SELECT u.id,u.full_name,u.email,u.phone,u.role,u.status,u.apartment_id,u.created_at,a.code apartment_code,sp.position,sp.department,sp.hire_date FROM users u LEFT JOIN apartments a ON a.id=u.apartment_id LEFT JOIN staff_profiles sp ON sp.user_id=u.id ${where} ORDER BY u.id DESC`,
    );
    res.json(rows);
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/users/:id/status", allow("manager"), async (req, res) => {
  try {
    const { status } = req.body;
    if (!["active", "rejected", "disabled"].includes(status))
      return res.status(400).json({ message: "Trạng thái không hợp lệ." });
    if (Number(req.params.id) === Number(req.user.id))
      return res.status(400).json({
        message: "Không thể tự thay đổi trạng thái tài khoản đang đăng nhập.",
      });
    const target = (
      await query("SELECT id,role,apartment_id FROM users WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!target)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    await query("UPDATE users SET status=? WHERE id=?", [
      status,
      req.params.id,
    ]);
    if (target.role === "resident" && target.apartment_id) {
      const active = (
        await query(
          "SELECT COUNT(*) n FROM users WHERE apartment_id=? AND role='resident' AND status='active'",
          [target.apartment_id],
        )
      )[0].n;
      await query("UPDATE apartments SET status=? WHERE id=?", [
        Number(active) > 0 ? "occupied" : "vacant",
        target.apartment_id,
      ]);
    }
    res.json({ message: "Đã cập nhật trạng thái tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/users", allow("manager"), async (req, res) => {
  try {
    const {
      full_name,
      email,
      phone,
      password,
      role,
      apartment_id,
      apartment_code,
      specialty,
    } = req.body;
    let resolvedApartmentId = apartment_id || null;
    if (
      (role || "resident") === "resident" &&
      apartment_code &&
      !resolvedApartmentId
    ) {
      const apt = (
        await query("SELECT id FROM apartments WHERE code=?", [
          String(apartment_code).trim(),
        ])
      )[0];
      if (!apt)
        return res
          .status(400)
          .json({ message: `Không tìm thấy căn hộ ${apartment_code}.` });
      resolvedApartmentId = apt.id;
    }
    if (
      !String(full_name || "").trim() ||
      !String(email || "").trim() ||
      !String(phone || "").trim() ||
      !password ||
      String(password).length < 8
    )
      return res.status(400).json({
        message:
          "Nhập đầy đủ họ tên, email, số điện thoại và mật khẩu tối thiểu 8 ký tự.",
      });
    const r = await query(
      "INSERT INTO users(full_name,email,phone,password_hash,role,status,apartment_id) VALUES(?,?,?,?,?,'active',?)",
      [
        full_name,
        email || null,
        phone || null,
        await bcrypt.hash(password, 12),
        role || "resident",
        (role || "resident") === "resident" ? resolvedApartmentId : null,
      ],
    );
    if (role === "technician")
      await query(
        "INSERT INTO staff_profiles(user_id,position,department,hire_date) VALUES(?,?,?,CURDATE())",
        [r.insertId, specialty || "Nhân viên kỹ thuật", "Kỹ thuật"],
      );
    if ((role || "resident") === "resident" && resolvedApartmentId)
      await query("UPDATE apartments SET status='occupied' WHERE id=?", [
        resolvedApartmentId,
      ]);
    res.status(201).json({ message: "Đã tạo tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/users/:id", allow("manager"), async (req, res) => {
  try {
    const { full_name, email, phone } = req.body;
    if (
      !String(full_name || "").trim() ||
      !String(email || "").trim() ||
      !String(phone || "").trim()
    )
      return res
        .status(400)
        .json({ message: "Cần nhập đầy đủ họ tên, email và số điện thoại." });
    let apartmentId = req.body.apartment_id || null;
    if (req.body.apartment_code !== undefined) {
      const code = String(req.body.apartment_code || "").trim();
      if (code) {
        const apt = (
          await query("SELECT id FROM apartments WHERE code=?", [code])
        )[0];
        if (!apt)
          return res
            .status(400)
            .json({ message: `Không tìm thấy căn hộ ${code}.` });
        apartmentId = apt.id;
      } else apartmentId = null;
    }
    const before = (
      await query("SELECT id,role,apartment_id FROM users WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!before)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    const r = await query(
      "UPDATE users SET full_name=?,email=?,phone=?,apartment_id=? WHERE id=?",
      [
        String(full_name).trim(),
        email || null,
        phone || null,
        before.role === "resident" ? apartmentId : null,
        req.params.id,
      ],
    );
    if (before.role === "resident") {
      for (const aptId of new Set(
        [before.apartment_id, apartmentId || null].filter(Boolean),
      )) {
        const active = (
          await query(
            "SELECT COUNT(*) n FROM users WHERE apartment_id=? AND role='resident' AND status='active'",
            [aptId],
          )
        )[0].n;
        await query("UPDATE apartments SET status=? WHERE id=?", [
          Number(active) > 0 ? "occupied" : "vacant",
          aptId,
        ]);
      }
    }
    if (before.role === "technician" && req.body.specialty !== undefined) {
      await query(
        "UPDATE staff_profiles SET position=?,department=? WHERE user_id=?",
        [
          String(req.body.specialty || "Nhân viên kỹ thuật").trim(),
          "Kỹ thuật",
          req.params.id,
        ],
      );
    }
    res.json({ message: "Đã cập nhật thông tin tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/users/:id", allow("manager"), async (req, res) => {
  try {
    if (Number(req.params.id) === Number(req.user.id))
      return res
        .status(400)
        .json({ message: "Không thể vô hiệu hóa tài khoản đang đăng nhập." });
    const u = (
      await query("SELECT id,role,apartment_id FROM users WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!u)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    if (u.role === "resident" && u.apartment_id) {
      const debt = await query(
        "SELECT COUNT(*) n FROM invoices WHERE apartment_id=? AND status IN ('unpaid','overdue')",
        [u.apartment_id],
      );
      if (debt[0].n)
        return res.status(409).json({
          message: "Cư dân còn hóa đơn chưa thanh toán. Không thể vô hiệu hóa.",
        });
    }
    await query("UPDATE users SET status='disabled' WHERE id=?", [u.id]);
    res.json({ message: "Đã chuyển tài khoản sang ngừng hoạt động." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/public/apartments", async (req, res) => {
  try {
    res.json(
      await query(
        "SELECT id,code,building,floor_no FROM apartments ORDER BY code",
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/apartments", auth, async (req, res) => {
  try {
    let sql = `SELECT a.*,COUNT(u.id) residents FROM apartments a LEFT JOIN users u ON u.apartment_id=a.id AND u.status='active'`;
    let p = [];
    if (req.user.role === "resident") {
      sql += " WHERE a.id=(SELECT apartment_id FROM users WHERE id=?)";
      p = [req.user.id];
    }
    sql += " GROUP BY a.id ORDER BY a.code";
    res.json(await query(sql, p));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/apartments", allow("manager"), async (req, res) => {
  try {
    const { code, building, floor_no, area, status } = req.body;
    if (!code || !floor_no || !area)
      return res
        .status(400)
        .json({ message: "Nhập mã căn hộ, tầng và diện tích." });
    await query(
      "INSERT INTO apartments(code,building,floor_no,area,status) VALUES(?,?,?,?,?)",
      [code, building || "Tòa A", floor_no, area, status || "vacant"],
    );
    res.json({ message: "Đã thêm căn hộ." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/apartments/:id", allow("manager"), async (req, res) => {
  try {
    const { code, building, floor_no, area, status } = req.body;
    await query(
      "UPDATE apartments SET code=?,building=?,floor_no=?,area=?,status=? WHERE id=?",
      [code, building, floor_no, area, status, req.params.id],
    );
    res.json({ message: "Đã cập nhật căn hộ." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/apartments/:id", allow("manager"), async (req, res) => {
  try {
    const n = await query("SELECT COUNT(*) n FROM users WHERE apartment_id=?", [
      req.params.id,
    ]);
    const inv = await query(
      "SELECT COUNT(*) n FROM invoices WHERE apartment_id=? AND status IN ('unpaid','overdue')",
      [req.params.id],
    );
    if (n[0].n || inv[0].n)
      return res.status(409).json({
        message:
          "Không thể xóa căn hộ đang có cư dân hoặc hóa đơn chưa thanh toán.",
      });
    await query("DELETE FROM apartments WHERE id=?", [req.params.id]);
    res.json({ message: "Đã xóa căn hộ." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/fees", allow("manager"), async (req, res) => {
  try {
    res.json(await query("SELECT * FROM fees ORDER BY id DESC"));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/fees", allow("manager"), async (req, res) => {
  try {
    const { name, unit_price, unit, description } = req.body;
    if (!name || Number(unit_price) <= 0)
      return res
        .status(400)
        .json({ message: "Tên phí và đơn giá lớn hơn 0 là bắt buộc." });
    await query(
      "INSERT INTO fees(name,unit_price,unit,description) VALUES(?,?,?,?)",
      [name, unit_price, unit || "tháng", description || ""],
    );
    res.json({ message: "Đã lưu danh mục phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/fees/:id", allow("manager"), async (req, res) => {
  try {
    const { name, unit_price, unit, description, active } = req.body;
    if (!String(name || "").trim() || Number(unit_price) <= 0)
      return res
        .status(400)
        .json({ message: "Tên phí và đơn giá phải hợp lệ." });
    const r = await query(
      "UPDATE fees SET name=?,unit_price=?,unit=?,description=?,active=? WHERE id=?",
      [
        name,
        unit_price,
        unit || "tháng",
        description || "",
        active ? 1 : 0,
        req.params.id,
      ],
    );
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy khoản phí." });
    res.json({ message: "Đã cập nhật khoản phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/fees/:id", allow("manager"), async (req, res) => {
  try {
    const r = await query("UPDATE fees SET active=0 WHERE id=?", [
      req.params.id,
    ]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy khoản phí." });
    res.json({ message: "Đã ngừng áp dụng khoản phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/invoices/generate", allow("manager"), async (req, res) => {
  if (req.body?.billing_mode === "manual") {
    const { title, amount, due_date } = req.body;
    const n = Number(amount);
    let apartmentId = Number(req.body.apartment_id || 0);
    const apartmentCode = String(req.body.apartment_code || "").trim();
    try {
      if (
        (!Number.isInteger(apartmentId) || apartmentId < 1) &&
        apartmentCode
      ) {
        const found = (
          await query("SELECT id FROM apartments WHERE code=?", [apartmentCode])
        )[0];
        apartmentId = Number(found?.id || 0);
      }
      if (
        !Number.isInteger(apartmentId) ||
        apartmentId < 1 ||
        !String(title || "").trim() ||
        !Number.isFinite(n) ||
        n <= 0 ||
        !due_date ||
        Number.isNaN(Date.parse(due_date))
      )
        return res.status(400).json({
          message:
            "Chọn hoặc nhập mã căn hộ, nội dung, số tiền lớn hơn 0 và hạn thanh toán hợp lệ.",
        });
      const apt = (
        await query("SELECT id FROM apartments WHERE id=?", [apartmentId])
      )[0];
      if (!apt)
        return res.status(404).json({ message: "Không tìm thấy căn hộ." });
      const invoice = await query(
        "INSERT INTO invoices(apartment_id,title,amount,due_date,status) VALUES(?,?,?,?, 'unpaid')",
        [apartmentId, String(title).trim(), n, due_date],
      );
      await query(
        "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,1,'khoản',?,?)",
        [invoice.insertId, String(title).trim(), n, n],
      );
      return res.status(201).json({ message: "Đã tạo hóa đơn thủ công." });
    } catch (e) {
      return fail(res, e);
    }
  }
  const c = await pool.getConnection();
  try {
    const { period, due_date } = req.body;
    if (!period || !due_date || Number.isNaN(Date.parse(due_date)))
      return res
        .status(400)
        .json({ message: "Chọn kỳ và hạn thanh toán hợp lệ." });
    await c.beginTransaction();
    let apartmentId = Number(req.body.apartment_id || 0);
    const apartmentCode = String(req.body.apartment_code || "").trim();
    if ((!Number.isInteger(apartmentId) || apartmentId < 1) && apartmentCode) {
      const [found] = await c.query("SELECT id FROM apartments WHERE code=?", [
        apartmentCode,
      ]);
      apartmentId = Number(found[0]?.id || 0);
      if (!apartmentId) {
        await c.rollback();
        return res
          .status(400)
          .json({ message: `Không tìm thấy căn hộ ${apartmentCode}.` });
      }
    }
    const [apartments] = await c.query(
      apartmentId
        ? "SELECT id,code,area FROM apartments WHERE status='occupied' AND id=?"
        : "SELECT id,code,area FROM apartments WHERE status='occupied'",
      apartmentId ? [apartmentId] : [],
    );
    const [fees] = await c.query(
      "SELECT id,name,unit_price,unit FROM fees WHERE active=1 ORDER BY id",
    );
    if (!apartments.length || !fees.length) {
      await c.rollback();
      return res.status(400).json({
        message: "Cần có căn hộ đang sử dụng và danh mục phí hoạt động.",
      });
    }
    let count = 0;
    const missing = [];
    for (const apt of apartments) {
      const [existing] = await c.query(
        "SELECT id FROM invoices WHERE apartment_id=? AND title LIKE ?",
        [apt.id, `%${period}%`],
      );
      if (existing.length) continue;
      let total = 0,
        lines = [];
      let incomplete = false;
      for (const fee of fees) {
        let qty = 1;
        const n = String(fee.name).toLowerCase();
        if (n.includes("điện") || n.includes("nước")) {
          const type = n.includes("điện") ? "electricity" : "water";
          const [rd] = await c.query(
            "SELECT old_value,new_value FROM meter_readings WHERE apartment_id=? AND meter_type=? AND DATE_FORMAT(reading_date,'%m/%Y')=? ORDER BY id DESC LIMIT 1",
            [apt.id, type, period],
          );
          if (!rd.length) {
            missing.push(
              `${apt.code} (${type === "electricity" ? "điện" : "nước"})`,
            );
            incomplete = true;
            break;
          }
          qty = Math.max(0, Number(rd[0].new_value) - Number(rd[0].old_value));
        } else if (/m²|m2/i.test(fee.unit || "")) qty = Number(apt.area || 0);
        const amount = qty * Number(fee.unit_price);
        total += amount;
        lines.push({
          description: fee.name,
          quantity: qty,
          unit: fee.unit || "",
          unit_price: Number(fee.unit_price),
          amount,
        });
      }
      if (incomplete) continue;
      const [invoice] = await c.query(
        "INSERT INTO invoices(apartment_id,title,amount,due_date,status) VALUES(?,?,?,?, 'unpaid')",
        [apt.id, `Hóa đơn kỳ ${period}`, total, due_date],
      );
      for (const line of lines) {
        await c.query(
          "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,?,?,?,?)",
          [
            invoice.insertId,
            line.description,
            line.quantity,
            line.unit,
            line.unit_price,
            line.amount,
          ],
        );
      }
      count++;
    }
    await c.commit();
    const unique = [...new Set(missing)];
    res.json({
      message: `Đã tạo ${count} hóa đơn.${unique.length ? ` Thiếu chỉ số: ${unique.join(", ")}.` : ""}`,
      count,
      missing: unique,
    });
  } catch (e) {
    await c.rollback();
    fail(res, e);
  } finally {
    c.release();
  }
});
app.post("/api/invoices/manual", allow("manager"), async (req, res) => {
  const c = await pool.getConnection();
  try {
    const { title, amount, due_date } = req.body;
    const n = Number(amount);
    let apartmentId = Number(req.body.apartment_id || 0);
    const apartmentCode = String(req.body.apartment_code || "").trim();
    if ((!Number.isInteger(apartmentId) || apartmentId < 1) && apartmentCode) {
      const [found] = await c.query("SELECT id FROM apartments WHERE code=?", [
        apartmentCode,
      ]);
      apartmentId = Number(found[0]?.id || 0);
    }
    if (
      !Number.isInteger(apartmentId) ||
      apartmentId < 1 ||
      !String(title || "").trim() ||
      !Number.isFinite(n) ||
      n <= 0 ||
      !due_date ||
      Number.isNaN(Date.parse(due_date))
    )
      return res.status(400).json({
        message:
          "Chọn hoặc nhập mã căn hộ, nội dung, số tiền lớn hơn 0 và hạn thanh toán hợp lệ.",
      });
    const [apt] = await c.query("SELECT id FROM apartments WHERE id=?", [
      apartmentId,
    ]);
    if (!apt.length)
      return res
        .status(404)
        .json({ message: `Không tìm thấy căn hộ ${apartmentCode || ""}.` });
    await c.beginTransaction();
    const [invoice] = await c.query(
      "INSERT INTO invoices(apartment_id,title,amount,due_date,status) VALUES(?,?,?,?, 'unpaid')",
      [apartmentId, String(title).trim(), n, due_date],
    );
    await c.query(
      "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,1,'khoản',?,?)",
      [invoice.insertId, String(title).trim(), n, n],
    );
    await c.commit();
    res.status(201).json({
      message: "Đã tạo hóa đơn và lưu chi tiết khoản thu.",
      id: invoice.insertId,
    });
  } catch (e) {
    await c.rollback();
    fail(res, e);
  } finally {
    c.release();
  }
});
app.get("/api/invoices", auth, async (req, res) => {
  try {
    let sql =
      "SELECT i.*,CONCAT('INV-',LPAD(i.id,5,'0')) invoice_code,i.title period,i.title details,a.code apartment_code,(SELECT u.full_name FROM users u WHERE u.apartment_id=a.id AND u.role='resident' AND u.status='active' LIMIT 1) resident_name FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE i.apartment_id=?";
      p = [u?.apartment_id || 0];
    }
    sql += " ORDER BY i.id DESC";
    const invoices = await query(sql, p);
    if (invoices.length) {
      const ids = invoices.map((x) => x.id);
      const marks = ids.map(() => "?").join(",");
      const items = await query(
        `SELECT invoice_id,description,quantity,unit,unit_price,amount FROM invoice_items WHERE invoice_id IN (${marks}) ORDER BY id`,
        ids,
      );
      const grouped = new Map();
      for (const item of items) {
        if (!grouped.has(item.invoice_id)) grouped.set(item.invoice_id, []);
        grouped.get(item.invoice_id).push(item);
      }
      for (const invoice of invoices)
        invoice.items = grouped.get(invoice.id) || [];
    }
    res.json(invoices);
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/invoices/:id", allow("manager"), async (req, res) => {
  try {
    const { apartment_id, title, amount, due_date } = req.body;
    const value = Number(amount);
    if (
      !apartment_id ||
      !String(title || "").trim() ||
      !Number.isFinite(value) ||
      value <= 0 ||
      !due_date ||
      Number.isNaN(Date.parse(due_date))
    )
      return res.status(400).json({
        message:
          "Chọn căn hộ, nhập nội dung, số tiền hợp lệ và hạn thanh toán.",
      });
    const current = (
      await query("SELECT id,status FROM invoices WHERE id=?", [req.params.id])
    )[0];
    if (!current)
      return res.status(404).json({ message: "Không tìm thấy hóa đơn." });
    if (current.status === "paid")
      return res
        .status(409)
        .json({ message: "Không thể sửa hóa đơn đã thanh toán." });
    const apt = (
      await query("SELECT id FROM apartments WHERE id=?", [apartment_id])
    )[0];
    if (!apt)
      return res.status(404).json({ message: "Không tìm thấy căn hộ." });
    await query(
      "UPDATE invoices SET apartment_id=?,title=?,amount=?,due_date=? WHERE id=?",
      [apartment_id, String(title).trim(), value, due_date, req.params.id],
    );
    await query("DELETE FROM invoice_items WHERE invoice_id=?", [
      req.params.id,
    ]);
    await query(
      "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,1,'khoản',?,?)",
      [req.params.id, String(title).trim(), value, value],
    );
    res.json({ message: "Đã cập nhật hóa đơn và chi tiết khoản thu." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/invoices/:id", allow("manager"), async (req, res) => {
  try {
    const current = (
      await query("SELECT id,status FROM invoices WHERE id=?", [req.params.id])
    )[0];
    if (!current)
      return res.status(404).json({ message: "Không tìm thấy hóa đơn." });
    if (current.status === "paid")
      return res
        .status(409)
        .json({ message: "Không thể xóa hóa đơn đã thanh toán." });
    await query("DELETE FROM invoice_items WHERE invoice_id=?", [
      req.params.id,
    ]);
    await query("DELETE FROM invoices WHERE id=?", [req.params.id]);
    res.json({ message: "Đã xóa hóa đơn." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/invoices/:id/pay", allow("resident"), async (req, res) => {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.query(
      "SELECT i.* ,u.apartment_id resident_apartment_id FROM invoices i JOIN users u ON u.id=? WHERE i.id=? FOR UPDATE",
      [req.user.id, req.params.id],
    );
    const i = rows[0];
    if (!i || Number(i.apartment_id) !== Number(i.resident_apartment_id)) {
      await c.rollback();
      return res.status(404).json({ message: "Không tìm thấy hóa đơn." });
    }
    if (!["unpaid", "overdue"].includes(i.status)) {
      await c.rollback();
      return res
        .status(400)
        .json({ message: "Hóa đơn không ở trạng thái chờ thanh toán." });
    }
    const code = "TXN-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    await c.query(
      "INSERT INTO payments(invoice_id,amount,payment_method,transaction_code,paid_at) VALUES(?,?,?,?,NOW())",
      [i.id, i.amount, req.body.method || "Chuyển khoản QR", code],
    );
    await c.query("UPDATE invoices SET status='paid' WHERE id=?", [i.id]);
    await c.commit();
    res.json({
      message: "Thanh toán mô phỏng thành công.",
      transaction_code: code,
    });
  } catch (e) {
    await c.rollback();
    fail(res, e);
  } finally {
    c.release();
  }
});
app.get("/api/payments", auth, async (req, res) => {
  try {
    let sql =
      "SELECT p.*,p.payment_method method,CONCAT('INV-',LPAD(i.id,5,'0')) invoice_code,i.title period,a.code apartment_code FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
    let params = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE a.id=?";
      params = [u?.apartment_id || 0];
    }
    sql += " ORDER BY p.id DESC";
    res.json(await query(sql, params));
  } catch (e) {
    fail(res, e);
  }
});

app.get("/api/issues", auth, async (req, res) => {
  try {
    let sql =
      "SELECT i.*,CONCAT('SC-',LPAD(i.id,5,'0')) issue_code,COALESCE(i.category,i.title) category,COALESCE(i.location,a.code) location,u.full_name resident_name,a.code apartment_code,t.full_name technician_name FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id LEFT JOIN users t ON t.id=i.technician_id";
    let p = [];
    if (req.user.role === "resident") {
      sql += " WHERE i.user_id=?";
      p = [req.user.id];
    } else if (req.user.role === "technician") {
      sql +=
        " WHERE i.technician_id=? AND i.status IN ('assigned','processing','pending_review','completed')";
      p = [req.user.id];
    }
    sql +=
      " ORDER BY FIELD(i.priority,'urgent','high','medium','low'),COALESCE(i.expected_date,'9999-12-31'),i.id DESC";
    res.json(await query(sql, p));
  } catch (e) {
    fail(res, e);
  }
});
app.post(
  "/api/issues",
  allow("resident"),
  upload.single("image"),
  async (req, res) => {
    try {
      const { category, location, description, priority } = req.body;
      if (!String(category || "").trim() || !String(description || "").trim())
        return res
          .status(400)
          .json({ message: "Vui lòng nhập loại sự cố và mô tả." });
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      if (!u?.apartment_id)
        return res.status(400).json({
          message:
            "Tài khoản chưa được gắn căn hộ. Vui lòng liên hệ Ban quản lý.",
        });
      const imagePath = req.file ? `/uploads/${req.file.filename}` : null;
      const result = await query(
        "INSERT INTO issues(user_id,apartment_id,title,category,location,description,priority,status,image_path) VALUES(?,?,?,?,?,?,?,'pending',?)",
        [
          req.user.id,
          u.apartment_id,
          String(category).trim(),
          String(category).trim(),
          String(location || "").trim(),
          String(description).trim(),
          ["low", "medium", "high", "urgent"].includes(priority)
            ? priority
            : "medium",
          imagePath,
        ],
      );
      await query(
        "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,'pending','pending',?)",
        [result.insertId, req.user.id, "Cư dân đã gửi phản ánh."],
      );
      res.status(201).json({ message: "Đã gửi phản ánh sự cố." });
    } catch (e) {
      fail(res, e);
    }
  },
);
app.patch(
  "/api/issues/:id/status",
  allow("manager", "technician"),
  upload.single("after_image"),
  async (req, res) => {
    try {
      const issueId = Number(req.params.id);
      const issue = (
        await query("SELECT * FROM issues WHERE id=?", [issueId])
      )[0];
      if (!issue)
        return res.status(404).json({ message: "Không tìm thấy phản ánh." });

      let status = String(req.body.status || "");
      const note = String(req.body.note || req.body.result || "").trim();

      if (req.user.role === "manager" && status === "accepted") {
        const technicianId = Number(req.body.technician_id);
        if (!Number.isInteger(technicianId) || technicianId < 1)
          return res
            .status(400)
            .json({ message: "Vui lòng chọn nhân viên kỹ thuật." });
        const technician = (
          await query(
            "SELECT id,full_name FROM users WHERE id=? AND role='technician' AND status='active'",
            [technicianId],
          )
        )[0];
        if (!technician)
          return res.status(400).json({
            message: "Nhân viên kỹ thuật không hợp lệ hoặc đã ngừng hoạt động.",
          });
        const expectedDate = req.body.expected_date || null;
        if (expectedDate && Number.isNaN(Date.parse(expectedDate)))
          return res.status(400).json({ message: "Hạn xử lý không hợp lệ." });
        const priority = ["low", "medium", "high", "urgent"].includes(
          req.body.priority,
        )
          ? req.body.priority
          : issue.priority;
        await query(
          "UPDATE issues SET technician_id=?,expected_date=?,priority=?,status='assigned' WHERE id=?",
          [technicianId, expectedDate, priority, issueId],
        );
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [
            issueId,
            req.user.id,
            issue.status,
            "assigned",
            `Ban quản lý đã phân công cho ${technician.full_name}${expectedDate ? ` · Hạn xử lý ${expectedDate}` : ""}.`,
          ],
        );
        return res.json({
          message:
            "Đã phân công nhân viên kỹ thuật. Công việc đang chờ nhân viên xác nhận nhận việc.",
        });
      }

      if (
        req.user.role === "technician" &&
        Number(issue.technician_id) !== Number(req.user.id)
      )
        return res
          .status(403)
          .json({ message: "Công việc này chưa được phân công cho bạn." });

      if (
        req.user.role === "technician" &&
        ["accepted", "in_progress", "processing"].includes(status)
      ) {
        if (issue.status !== "assigned")
          return res
            .status(409)
            .json({ message: "Công việc không ở trạng thái chờ tiếp nhận." });
        status = "processing";
        await query("UPDATE issues SET status='processing' WHERE id=?", [
          issueId,
        ]);
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [
            issueId,
            req.user.id,
            issue.status,
            status,
            note || "Nhân viên đã xác nhận nhận việc.",
          ],
        );
        return res.json({
          message: "Đã nhận nhiệm vụ. Trạng thái chuyển sang đang xử lý.",
        });
      }

      if (req.user.role === "technician" && status === "pending_review") {
        if (!note)
          return res
            .status(400)
            .json({ message: "Vui lòng nhập kết quả xử lý." });
        if (!req.file)
          return res
            .status(400)
            .json({ message: "Vui lòng đính kèm ảnh sau khi xử lý." });
        const afterImage = `/uploads/${req.file.filename}`;
        await query(
          "UPDATE issues SET status='pending_review',result=?,after_image=? WHERE id=?",
          [String(req.body.result || note).trim(), afterImage, issueId],
        );
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [issueId, req.user.id, issue.status, "pending_review", note],
        );
        return res.json({
          message: "Đã gửi kết quả và ảnh để Ban quản lý nghiệm thu.",
        });
      }

      if (req.user.role === "manager" && status === "completed") {
        if (issue.status !== "pending_review")
          return res
            .status(400)
            .json({ message: "Chỉ nghiệm thu công việc đang chờ nghiệm thu." });
        await query("UPDATE issues SET status='completed' WHERE id=?", [
          issueId,
        ]);
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [
            issueId,
            req.user.id,
            issue.status,
            "completed",
            note || "Ban quản lý đã nghiệm thu.",
          ],
        );
        return res.json({ message: "Đã nghiệm thu và hoàn thành công việc." });
      }

      if (req.user.role === "manager" && status === "rework") {
        if (!note)
          return res
            .status(400)
            .json({ message: "Vui lòng nhập lý do yêu cầu xử lý lại." });
        await query(
          "UPDATE issues SET status='processing',reject_reason=? WHERE id=?",
          [note, issueId],
        );
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [
            issueId,
            req.user.id,
            issue.status,
            "processing",
            `Yêu cầu xử lý lại: ${note}`,
          ],
        );
        return res.json({ message: "Đã yêu cầu nhân viên xử lý lại." });
      }

      if (req.user.role === "manager" && status === "rejected") {
        if (!note)
          return res
            .status(400)
            .json({ message: "Vui lòng nhập lý do từ chối." });
        await query(
          "UPDATE issues SET status='rejected',reject_reason=? WHERE id=?",
          [note, issueId],
        );
        await query(
          "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
          [issueId, req.user.id, issue.status, "rejected", note],
        );
        return res.json({ message: "Đã từ chối phản ánh." });
      }

      return res
        .status(400)
        .json({ message: "Trạng thái hoặc thao tác không hợp lệ." });
    } catch (e) {
      fail(res, e);
    }
  },
);
app.patch("/api/issues/:id/cancel", allow("resident"), async (req, res) => {
  try {
    const r = await query(
      "UPDATE issues SET status='cancelled' WHERE id=? AND user_id=? AND status='pending'",
      [req.params.id, req.user.id],
    );
    if (!r.affectedRows)
      return res
        .status(400)
        .json({ message: "Chỉ được hủy phản ánh đang chờ." });
    await query(
      "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?, 'pending','cancelled',?)",
      [req.params.id, req.user.id, "Cư dân đã hủy phản ánh."],
    );
    res.json({ message: "Đã hủy phản ánh." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/issues/:id/review", allow("resident"), async (req, res) => {
  try {
    const rating = Number(req.body.rating);
    const review = String(req.body.review || "").trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      return res.status(400).json({ message: "Đánh giá phải từ 1 đến 5 sao." });
    const result = await query(
      "UPDATE issues SET rating=?,review=? WHERE id=? AND user_id=? AND status='completed' AND rating IS NULL",
      [rating, review || null, req.params.id, req.user.id],
    );
    if (!result.affectedRows)
      return res
        .status(400)
        .json({ message: "Chỉ đánh giá một lần, khi phản ánh đã hoàn thành." });
    res.json({ message: "Cảm ơn đánh giá của bạn." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issue-logs/:id", auth, async (req, res) => {
  try {
    const issue = (
      await query("SELECT id,user_id,technician_id FROM issues WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!issue)
      return res.status(404).json({ message: "Không tìm thấy phản ánh." });
    if (
      (req.user.role === "resident" &&
        Number(issue.user_id) !== Number(req.user.id)) ||
      (req.user.role === "technician" &&
        Number(issue.technician_id) !== Number(req.user.id))
    )
      return res
        .status(403)
        .json({ message: "Bạn không có quyền xem lịch sử phản ánh này." });
    res.json(
      await query(
        "SELECT l.*,u.full_name actor_name,l.user_id actor_id,l.new_status action FROM issue_logs l JOIN users u ON u.id=l.user_id WHERE l.issue_id=? ORDER BY l.id",
        [req.params.id],
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/technicians", allow("manager"), async (req, res) => {
  try {
    res.json(
      await query(
        "SELECT id,full_name,email,phone FROM users WHERE role='technician' AND status='active'",
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issue-costs", auth, async (req, res) => {
  try {
    if (!["manager", "technician"].includes(req.user.role))
      return res
        .status(403)
        .json({ message: "Bạn không có quyền xem báo cáo chi phí." });
    let sql =
      "SELECT c.*,CONCAT('SC-',i.id) issue_code,i.apartment_id,a.code apartment_code,u.full_name technician_name,c.description reason,c.amount total_cost,CASE WHEN c.applied_invoice_id IS NOT NULL THEN 'approved' WHEN c.description LIKE '[TỪ CHỐI]%' THEN 'rejected' WHEN c.description LIKE '[KHU CHUNG]%' THEN 'approved' ELSE 'pending' END status FROM issue_costs c JOIN issues i ON i.id=c.issue_id LEFT JOIN apartments a ON a.id=i.apartment_id LEFT JOIN users u ON u.id=c.created_by";
    let p = [];
    if (req.user.role === "technician") {
      sql += " WHERE c.created_by=?";
      p = [req.user.id];
    }
    sql += " ORDER BY c.id DESC";
    res.json(await query(sql, p));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/issues/:id/costs", allow("technician"), async (req, res) => {
  try {
    const i = (
      await query("SELECT id,technician_id FROM issues WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!i) return res.status(404).json({ message: "Không tìm thấy sự cố." });
    if (Number(i.technician_id) !== Number(req.user.id))
      return res.status(403).json({
        message: "Chỉ nhân viên được phân công mới được báo cáo chi phí.",
      });
    const { reason, other_cost } = req.body;
    const amount = Number(other_cost);
    if (!String(reason || "").trim() || !Number.isFinite(amount) || amount <= 0)
      return res
        .status(400)
        .json({ message: "Nhập lý do và chi phí lớn hơn 0." });
    await query(
      "INSERT INTO issue_costs(issue_id,description,amount,created_by) VALUES(?,?,?,?)",
      [i.id, reason, amount, req.user.id],
    );
    res.status(201).json({ message: "Đã gửi báo cáo chi phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/issue-costs/:id/review", allow("manager"), async (req, res) => {
  const c = await pool.getConnection();
  try {
    const { status, note } = req.body;
    if (!["approved", "rejected"].includes(status))
      return res
        .status(400)
        .json({ message: "Trạng thái duyệt không hợp lệ." });
    const [rows] = await c.query(
      "SELECT c.*,i.apartment_id FROM issue_costs c JOIN issues i ON i.id=c.issue_id WHERE c.id=?",
      [req.params.id],
    );
    const cost = rows[0];
    if (!cost)
      return res
        .status(404)
        .json({ message: "Không tìm thấy báo cáo chi phí." });
    if (
      cost.applied_invoice_id ||
      String(cost.description || "").match(/^\[(TỪ CHỐI|KHU CHUNG)\]/)
    )
      return res.status(409).json({ message: "Báo cáo này đã được xử lý." });
    if (status === "rejected" && !String(note || "").trim())
      return res.status(400).json({ message: "Nhập lý do từ chối." });
    await c.beginTransaction();
    if (status === "approved") {
      const [inv] = await c.query(
        "INSERT INTO invoices(apartment_id,title,amount,due_date,status) VALUES(?,?,?,DATE_ADD(CURDATE(),INTERVAL 15 DAY),'unpaid')",
        [
          cost.apartment_id,
          `Chi phí phát sinh sự cố #${cost.issue_id}`,
          cost.amount,
        ],
      );
      await c.query(
        "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,1,'khoản',?,?)",
        [
          inv.insertId,
          `Chi phí sự cố #${cost.issue_id}`,
          cost.amount,
          cost.amount,
        ],
      );
      await c.query("UPDATE issue_costs SET applied_invoice_id=? WHERE id=?", [
        inv.insertId,
        cost.id,
      ]);
    } else {
      await c.query("UPDATE issue_costs SET description=? WHERE id=?", [
        `[TỪ CHỐI] ${String(note).trim()} | ${cost.description}`,
        cost.id,
      ]);
    }
    await c.commit();
    res.json({
      message:
        status === "approved"
          ? "Đã duyệt và tạo hóa đơn thu chi phí."
          : "Đã từ chối báo cáo chi phí.",
    });
  } catch (e) {
    await c.rollback();
    fail(res, e);
  } finally {
    c.release();
  }
});

// Tiện ích & dịch vụ: dùng đúng các cột hiện có trong bảng amenities.
query(
  "CREATE TABLE IF NOT EXISTS amenity_bookings (id INT AUTO_INCREMENT PRIMARY KEY, amenity_id INT NOT NULL, user_id INT NOT NULL, booking_date DATE NOT NULL, slot VARCHAR(20) NOT NULL, status VARCHAR(12) NOT NULL DEFAULT 'pending', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
).catch(console.error);
const bad = (res, e) => {
  console.error(e);
  res.status(500).json({ message: "Không xử lý được lịch đặt." });
};

app.get("/api/bookings", allow("resident", "manager"), async (req, res) => {
  try {
    const mine = req.user.role === "resident";
    res.json(
      await query(
        `SELECT b.id, b.slot, b.status, DATE_FORMAT(b.booking_date, '%d/%m/%Y') booking_date, a.name amenity, u.full_name FROM amenity_bookings b JOIN amenities a ON a.id = b.amenity_id JOIN users u ON u.id = b.user_id ${mine ? "WHERE b.user_id = ?" : ""} ORDER BY b.id DESC`,
        mine ? [req.user.id] : [],
      ),
    );
  } catch (e) {
    bad(res, e);
  }
});

app.post("/api/bookings", allow("resident"), async (req, res) => {
  try {
    const { amenity_id, booking_date, slot } = req.body;
    const today = new Date().toLocaleDateString("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
    });
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(booking_date) ||
      booking_date < today ||
      !["06:00-08:00", "08:00-10:00", "16:00-18:00", "18:00-20:00"].includes(
        slot,
      )
    )
      return res
        .status(400)
        .json({ message: "Ngày hoặc khung giờ không hợp lệ." });
    const r = await query(
      `INSERT INTO amenity_bookings (amenity_id, user_id, booking_date, slot) SELECT id, ?, ?, ? FROM amenities WHERE id = ? AND status = 'available' AND NOT EXISTS (SELECT 1 FROM amenity_bookings WHERE amenity_id = ? AND booking_date = ? AND slot = ? AND status IN ('pending','approved'))`,
      [
        req.user.id,
        booking_date,
        slot,
        amenity_id,
        amenity_id,
        booking_date,
        slot,
      ],
    );
    if (!r.affectedRows)
      return res
        .status(409)
        .json({ message: "Khung giờ đã được đặt hoặc tiện ích tạm ngưng." });
    res.status(201).json({ message: "Đã gửi yêu cầu đặt lịch." });
  } catch (e) {
    bad(res, e);
  }
});

app.patch(
  "/api/bookings/:id",
  allow("resident", "manager"),
  async (req, res) => {
    try {
      const { status } = req.body,
        mine = req.user.role === "resident";
      if (!(mine ? ["cancelled"] : ["approved", "rejected"]).includes(status))
        return res.status(400).json({ message: "Trạng thái không hợp lệ." });
      const r = await query(
        `UPDATE amenity_bookings SET status = ? WHERE id = ? AND ${mine ? "user_id = ? AND status IN ('pending','approved')" : "status = 'pending'"}`,
        mine ? [status, req.params.id, req.user.id] : [status, req.params.id],
      );
      if (!r.affectedRows)
        return res
          .status(409)
          .json({ message: "Lịch này không còn cập nhật được." });
      res.json({ message: "Đã cập nhật lịch đặt." });
    } catch (e) {
      bad(res, e);
    }
  },
);

app.get("/api/amenities", auth, async (req, res) => {
  try {
    const rows = await query(
      "SELECT id,name,description,location,status,created_at FROM amenities ORDER BY id DESC",
    );
    res.json(rows);
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/amenities", allow("manager"), async (req, res) => {
  try {
    const { name, description, location, status } = req.body;
    if (!String(name || "").trim())
      return res.status(400).json({ message: "Vui lòng nhập tên tiện ích." });
    const valid = ["available", "maintenance", "unavailable"].includes(status)
      ? status
      : "available";
    const r = await query(
      "INSERT INTO amenities(name,description,location,status) VALUES(?,?,?,?)",
      [String(name).trim(), description || null, location || null, valid],
    );
    res.status(201).json({ message: "Đã thêm tiện ích.", id: r.insertId });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/amenities/:id", allow("manager"), async (req, res) => {
  try {
    const { name, description, location, status } = req.body;
    if (!String(name || "").trim())
      return res.status(400).json({ message: "Vui lòng nhập tên tiện ích." });
    if (!["available", "maintenance", "unavailable"].includes(status))
      return res
        .status(400)
        .json({ message: "Trạng thái tiện ích không hợp lệ." });
    const r = await query(
      "UPDATE amenities SET name=?,description=?,location=?,status=? WHERE id=?",
      [
        String(name).trim(),
        description || null,
        location || null,
        status,
        req.params.id,
      ],
    );
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy tiện ích." });
    res.json({ message: "Đã cập nhật tiện ích." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/amenities/:id", allow("manager"), async (req, res) => {
  try {
    const r = await query("DELETE FROM amenities WHERE id=?", [req.params.id]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy tiện ích." });
    res.json({ message: "Đã xóa tiện ích." });
  } catch (e) {
    fail(res, e);
  }
});

// Thông báo: schema hiện tại lưu author_id và status, chưa có cột audience.
app.get("/api/announcements", auth, async (req, res) => {
  try {
    const rows = await query(
      "SELECT a.id,a.title,a.content,a.author_id,a.status,a.created_at,(r.id IS NOT NULL) is_read FROM announcements a LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=? WHERE a.status='published' ORDER BY a.id DESC",
      [req.user.id],
    );
    res.json(rows);
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/announcements", allow("manager"), async (req, res) => {
  try {
    const { title, content } = req.body;
    if (!String(title || "").trim() || !String(content || "").trim())
      return res
        .status(400)
        .json({ message: "Vui lòng nhập tiêu đề và nội dung thông báo." });
    const r = await query(
      "INSERT INTO announcements(title,content,author_id,status) VALUES(?,?,?,'published')",
      [String(title).trim(), String(content).trim(), req.user.id],
    );
    res.status(201).json({ message: "Đã đăng thông báo.", id: r.insertId });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/announcements/:id", allow("manager"), async (req, res) => {
  try {
    const r = await query("DELETE FROM announcements WHERE id=?", [
      req.params.id,
    ]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy thông báo." });
    res.json({ message: "Đã xóa thông báo." });
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/announcements/:id/read", auth, async (req, res) => {
  try {
    const a = (
      await query(
        "SELECT id FROM announcements WHERE id=? AND status='published'",
        [req.params.id],
      )
    )[0];
    if (!a)
      return res.status(404).json({ message: "Không tìm thấy thông báo." });
    const read = (
      await query(
        "SELECT id FROM announcement_reads WHERE announcement_id=? AND user_id=? LIMIT 1",
        [a.id, req.user.id],
      )
    )[0];
    if (!read)
      await query(
        "INSERT INTO announcement_reads(announcement_id,user_id) VALUES(?,?)",
        [a.id, req.user.id],
      );
    res.json({ message: "Đã đánh dấu thông báo đã đọc." });
  } catch (e) {
    fail(res, e);
  }
});

// Chỉ số điện/nước: API nhận cả tên trường cũ từ giao diện và tên cột chuẩn DB.
app.get(
  "/api/meter-readings",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      let sql =
        "SELECT m.id,m.apartment_id,a.code apartment_code,a.building apartment_building,m.user_id,u.full_name technician_name,m.meter_type,m.meter_type utility_type,DATE_FORMAT(m.reading_date,'%m/%Y') period,m.old_value,m.old_value start_reading,m.new_value,m.new_value end_reading,(m.new_value-m.old_value) as `usage`,m.reading_date,m.note,m.note notes,m.created_at FROM meter_readings m LEFT JOIN apartments a ON a.id=m.apartment_id LEFT JOIN users u ON u.id=m.user_id";
      const params = [];
      if (req.user.role === "technician") {
        sql += " WHERE m.user_id=?";
        params.push(req.user.id);
      }
      sql += " ORDER BY m.reading_date DESC,m.id DESC";
      res.json(await query(sql, params));
    } catch (e) {
      fail(res, e);
    }
  },
);
app.post("/api/meter-readings", allow("technician"), async (req, res) => {
  try {
    let apartmentId = Number(req.body.apartment_id);
    const apartmentCode = String(req.body.apartment_code || "").trim();
    if ((!Number.isInteger(apartmentId) || apartmentId < 1) && apartmentCode) {
      const found = (
        await query("SELECT id FROM apartments WHERE code=?", [apartmentCode])
      )[0];
      apartmentId = Number(found?.id || 0);
    }
    const meterType = req.body.meter_type || req.body.utility_type;
    const oldValue = Number(req.body.old_value ?? req.body.start_reading);
    const newValue = Number(req.body.new_value ?? req.body.end_reading);
    const period = String(req.body.period || "").trim();
    const note = req.body.note ?? req.body.notes ?? null;
    const match = period.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
    if (!Number.isInteger(apartmentId) || apartmentId < 1)
      return res
        .status(400)
        .json({ message: "Vui lòng chọn mã căn hộ hợp lệ." });
    if (!["electricity", "water"].includes(meterType))
      return res.status(400).json({ message: "Loại chỉ số không hợp lệ." });
    if (!match)
      return res
        .status(400)
        .json({ message: "Kỳ ghi nhận phải theo định dạng MM/YYYY." });
    if (
      !Number.isFinite(oldValue) ||
      !Number.isFinite(newValue) ||
      oldValue < 0 ||
      newValue < oldValue
    )
      return res.status(400).json({
        message: "Chỉ số cuối kỳ phải lớn hơn hoặc bằng chỉ số đầu kỳ.",
      });
    const apartment = (
      await query("SELECT id FROM apartments WHERE id=?", [apartmentId])
    )[0];
    if (!apartment)
      return res
        .status(404)
        .json({ message: "Không tìm thấy căn hộ đã chọn." });
    const readingDate = `${match[2]}-${match[1]}-01`;
    const exists = (
      await query(
        "SELECT id FROM meter_readings WHERE apartment_id=? AND meter_type=? AND DATE_FORMAT(reading_date,'%m/%Y')=? LIMIT 1",
        [apartmentId, meterType, period],
      )
    )[0];
    if (exists)
      return res
        .status(409)
        .json({ message: "Căn hộ đã có chỉ số loại này trong kỳ đã chọn." });
    const r = await query(
      "INSERT INTO meter_readings(apartment_id,user_id,meter_type,old_value,new_value,reading_date,note) VALUES(?,?,?,?,?,?,?)",
      [
        apartmentId,
        req.user.id,
        meterType,
        oldValue,
        newValue,
        readingDate,
        note,
      ],
    );
    const saved = (
      await query(
        "SELECT m.id,m.apartment_id,a.code apartment_code,m.user_id,m.meter_type,m.meter_type utility_type,DATE_FORMAT(m.reading_date,'%m/%Y') period,m.old_value,m.old_value start_reading,m.new_value,m.new_value end_reading,(m.new_value-m.old_value) as `usage`,m.reading_date,m.note,m.note notes,m.created_at FROM meter_readings m LEFT JOIN apartments a ON a.id=m.apartment_id WHERE m.id=?",
        [r.insertId],
      )
    )[0];
    res.status(201).json({ message: "Đã lưu chỉ số điện/nước.", ...saved });
  } catch (e) {
    fail(res, e);
  }
});
app.put(
  "/api/meter-readings/:id",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const old = (
        await query("SELECT * FROM meter_readings WHERE id=?", [id])
      )[0];
      if (!old)
        return res
          .status(404)
          .json({ message: "Không tìm thấy bản ghi chỉ số." });
      if (
        req.user.role === "technician" &&
        Number(old.user_id) !== Number(req.user.id)
      )
        return res
          .status(403)
          .json({ message: "Bạn chỉ được sửa chỉ số do mình ghi nhận." });
      let apartmentId = Number(req.body.apartment_id ?? old.apartment_id);
      const apartmentCode = String(req.body.apartment_code || "").trim();
      if (apartmentCode) {
        const found = (
          await query("SELECT id FROM apartments WHERE code=?", [apartmentCode])
        )[0];
        if (!found)
          return res
            .status(400)
            .json({ message: `Không tìm thấy căn hộ ${apartmentCode}.` });
        apartmentId = Number(found.id);
      }
      const meterType =
        req.body.meter_type || req.body.utility_type || old.meter_type;
      const oldValue = Number(
        req.body.old_value ?? req.body.start_reading ?? old.old_value,
      );
      const newValue = Number(
        req.body.new_value ?? req.body.end_reading ?? old.new_value,
      );
      const period = String(req.body.period || "").trim();
      let readingDate = old.reading_date;
      if (period) {
        const match = period.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
        if (!match)
          return res
            .status(400)
            .json({ message: "Kỳ ghi nhận phải theo định dạng MM/YYYY." });
        readingDate = `${match[2]}-${match[1]}-01`;
      }
      if (
        !Number.isInteger(apartmentId) ||
        apartmentId < 1 ||
        !["electricity", "water"].includes(meterType) ||
        !Number.isFinite(oldValue) ||
        !Number.isFinite(newValue) ||
        oldValue < 0 ||
        newValue < oldValue
      )
        return res
          .status(400)
          .json({ message: "Thông tin chỉ số không hợp lệ." });
      const apartment = (
        await query("SELECT id FROM apartments WHERE id=?", [apartmentId])
      )[0];
      if (!apartment)
        return res.status(404).json({ message: "Không tìm thấy căn hộ." });
      const duplicate = (
        await query(
          "SELECT id FROM meter_readings WHERE apartment_id=? AND meter_type=? AND reading_date=? AND id<>? LIMIT 1",
          [apartmentId, meterType, readingDate, id],
        )
      )[0];
      if (duplicate)
        return res
          .status(409)
          .json({ message: "Căn hộ đã có chỉ số cùng loại trong kỳ này." });
      await query(
        "UPDATE meter_readings SET apartment_id=?,meter_type=?,old_value=?,new_value=?,reading_date=?,note=? WHERE id=?",
        [
          apartmentId,
          meterType,
          oldValue,
          newValue,
          readingDate,
          req.body.note ?? req.body.notes ?? old.note,
          id,
        ],
      );
      const saved = (
        await query(
          "SELECT m.id,m.apartment_id,a.code apartment_code,m.user_id,m.meter_type,m.meter_type utility_type,DATE_FORMAT(m.reading_date,'%m/%Y') period,m.old_value,m.old_value start_reading,m.new_value,m.new_value end_reading,(m.new_value-m.old_value) as `usage`,m.reading_date,m.note,m.note notes,m.created_at FROM meter_readings m LEFT JOIN apartments a ON a.id=m.apartment_id WHERE m.id=?",
          [id],
        )
      )[0];
      res.json({ message: "Đã cập nhật chỉ số.", ...saved });
    } catch (e) {
      fail(res, e);
    }
  },
);
app.delete(
  "/api/meter-readings/:id",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      const row = (
        await query("SELECT id,user_id FROM meter_readings WHERE id=?", [
          req.params.id,
        ])
      )[0];
      if (!row)
        return res
          .status(404)
          .json({ message: "Không tìm thấy bản ghi chỉ số." });
      if (
        req.user.role === "technician" &&
        Number(row.user_id) !== Number(req.user.id)
      )
        return res
          .status(403)
          .json({ message: "Bạn chỉ được xóa chỉ số do mình ghi nhận." });
      await query("DELETE FROM meter_readings WHERE id=?", [req.params.id]);
      res.json({ message: "Đã xóa bản ghi chỉ số." });
    } catch (e) {
      fail(res, e);
    }
  },
);

// Khoản chi vận hành nội bộ: chỉ khoản đã duyệt mới được tính vào báo cáo tài chính.
app.get("/api/expenses", allow("manager"), async (req, res) => {
  try {
    const rows = await query(
      `SELECT e.*, creator.full_name creator_name, approver.full_name approver_name
       FROM expenses e LEFT JOIN users creator ON creator.id=e.created_by
       LEFT JOIN users approver ON approver.id=e.approved_by ORDER BY e.incurred_at DESC,e.id DESC`,
    );
    res.json(rows);
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/expenses", allow("manager"), async (req, res) => {
  try {
    const title = String(req.body.title || "").trim();
    const category = String(req.body.category || "Khác").trim();
    const description = String(req.body.description || "").trim();
    const amount = Number(req.body.amount);
    const incurredAt =
      req.body.incurred_at || new Date().toISOString().slice(0, 10);
    const allowedCategories = [
      "Bảo trì/sửa chữa",
      "Vệ sinh",
      "An ninh",
      "Vận hành",
      "Điện nước khu vực chung",
      "Khác",
    ];
    if (
      !title ||
      title.length > 150 ||
      !allowedCategories.includes(category) ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(incurredAt) ||
      Number.isNaN(Date.parse(incurredAt))
    )
      return res.status(400).json({
        message:
          "Nhập nội dung, loại chi, ngày phát sinh và số tiền hợp lệ (lớn hơn 0).",
      });
    const result = await query(
      `INSERT INTO expenses(title,amount,category,description,created_by,incurred_at,status)
       VALUES(?,?,?,?,?,?,'pending')`,
      [title, amount, category, description || null, req.user.id, incurredAt],
    );
    res.status(201).json({
      message: "Đã ghi nhận khoản chi, đang chờ duyệt.",
      id: result.insertId,
    });
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/expenses/:id/review", allow("manager"), async (req, res) => {
  try {
    const status = String(req.body.status || "");
    const reason = String(req.body.reason || "").trim();
    if (!["approved", "rejected"].includes(status))
      return res
        .status(400)
        .json({ message: "Trạng thái duyệt không hợp lệ." });
    if (status === "rejected" && !reason)
      return res.status(400).json({ message: "Nhập lý do từ chối khoản chi." });
    const result = await query(
      `UPDATE expenses SET status=?,approved_by=?,approved_at=NOW(),rejection_reason=?
       WHERE id=? AND status='pending'`,
      [
        status,
        req.user.id,
        status === "rejected" ? reason : null,
        req.params.id,
      ],
    );
    if (!result.affectedRows)
      return res
        .status(409)
        .json({ message: "Khoản chi không tồn tại hoặc đã được xử lý." });
    res.json({
      message:
        status === "approved" ? "Đã duyệt khoản chi." : "Đã từ chối khoản chi.",
    });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/reports", allow("manager"), async (req, res) => {
  try {
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;
    const validDate = (v) =>
      !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
    if (!validDate(from) || !validDate(to) || (from && to && from > to))
      return res
        .status(400)
        .json({ message: "Khoảng thời gian báo cáo không hợp lệ." });
    const dateClause = (column) =>
      `${column} >= COALESCE(?, '1000-01-01') AND ${column} < DATE_ADD(COALESCE(?, '9999-12-31'), INTERVAL 1 DAY)`;
    const [paid] = await pool.query(
      `SELECT COALESCE(SUM(amount),0) total FROM payments WHERE ${dateClause("paid_at")}`,
      [from, to],
    );
    const [debt] = await pool.query(
      `SELECT COALESCE(SUM(GREATEST(i.amount-COALESCE(p.total,0),0)),0) total
       FROM invoices i LEFT JOIN (SELECT invoice_id,SUM(amount) total FROM payments GROUP BY invoice_id) p ON p.invoice_id=i.id
       WHERE i.status<>'paid' AND GREATEST(i.amount-COALESCE(p.total,0),0)>0`,
    );
    const [expenses] = await pool.query(
      `SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE status='approved' AND ${dateClause("incurred_at")}`,
      [from, to],
    );
    const byIssue = await query(
      "SELECT status,COUNT(*) count FROM issues GROUP BY status",
    );
    const byMonth = await query(
      `SELECT DATE_FORMAT(paid_at,'%m/%Y') month,SUM(amount) revenue FROM payments
       WHERE paid_at>=COALESCE(?,DATE_SUB(CURDATE(),INTERVAL 6 MONTH)) AND paid_at<DATE_ADD(COALESCE(?,CURDATE()),INTERVAL 1 DAY)
       GROUP BY DATE_FORMAT(paid_at,'%Y-%m'),DATE_FORMAT(paid_at,'%m/%Y') ORDER BY MIN(paid_at)`,
      [from, to],
    );
    res.json({
      revenue: paid[0].total,
      debt: debt[0].total,
      expenses: expenses[0].total,
      balance: Number(paid[0].total) - Number(expenses[0].total),
      byIssue,
      byMonth,
    });
  } catch (e) {
    fail(res, e);
  }
});
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  res.status(status).json({ message: err.message || "Dữ liệu không hợp lệ." });
});
// Bổ sung các cột nghiệp vụ còn thiếu cho database đã tồn tại.
async function ensureRuntimeSchema() {
  const columns = [
    ["technician_id", "INT NULL"],
    ["category", "VARCHAR(80) NULL"],
    ["location", "VARCHAR(180) NULL"],
    ["expected_date", "DATE NULL"],
    ["result", "TEXT NULL"],
    ["after_image", "VARCHAR(255) NULL"],
    ["reject_reason", "TEXT NULL"],
    ["image_path", "VARCHAR(255) NULL"],
    ["rating", "INT NULL"],
    ["review", "TEXT NULL"],
  ];
  const existing = await query(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='issues'",
  );
  const names = new Set(existing.map((x) => x.COLUMN_NAME));
  for (const [name, definition] of columns) {
    if (!names.has(name))
      await query(`ALTER TABLE issues ADD COLUMN ${name} ${definition}`);
  }
  const expenseColumns = await query(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='expenses'",
  );
  const expenseNames = new Set(expenseColumns.map((x) => x.COLUMN_NAME));
  const expenseMigrations = [
    ["incurred_at", "DATE NULL"],
    [
      "status",
      "ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending'",
    ],
    ["approved_by", "INT NULL"],
    ["approved_at", "DATETIME NULL"],
    ["rejection_reason", "TEXT NULL"],
  ];
  const hadExpenseStatus = expenseNames.has("status");
  for (const [name, definition] of expenseMigrations) {
    if (!expenseNames.has(name))
      await query(`ALTER TABLE expenses ADD COLUMN ${name} ${definition}`);
  }
  await query(
    "UPDATE expenses SET incurred_at=DATE(created_at) WHERE incurred_at IS NULL",
  );
  // Dữ liệu khoản chi cũ đã được dùng trong báo cáo trước đây nên giữ trạng thái đã xác nhận.
  if (!hadExpenseStatus)
    await query(
      "UPDATE expenses SET status='approved',approved_at=created_at WHERE status='pending'",
    );
  await query("UPDATE issues SET status='pending' WHERE status IS NULL");
  await query("UPDATE issues SET category=title WHERE category IS NULL");
  await query(
    "UPDATE issues SET location=SUBSTRING_INDEX(title,' - ',-1) WHERE location IS NULL AND title LIKE '% - %'",
  );
  await query(
    "ALTER TABLE issues MODIFY priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium'",
  );
  await query(
    "ALTER TABLE issues MODIFY status ENUM('pending','assigned','processing','pending_review','completed','rejected','cancelled') NOT NULL DEFAULT 'pending'",
  );
  await query(`
    CREATE TABLE IF NOT EXISTS invoice_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_id INT NOT NULL,
      description VARCHAR(200) NOT NULL,
      quantity DECIMAL(12,3) NOT NULL DEFAULT 1,
      unit VARCHAR(30) NULL,
      unit_price DECIMAL(12,2) NOT NULL DEFAULT 0,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_invoice_items_invoice (invoice_id)
    )
  `);
  const oldInvoices = await query(
    "SELECT i.id,i.title,i.amount FROM invoices i LEFT JOIN invoice_items x ON x.invoice_id=i.id WHERE x.id IS NULL",
  );
  for (const invoice of oldInvoices) {
    await query(
      "INSERT INTO invoice_items(invoice_id,description,quantity,unit,unit_price,amount) VALUES(?,?,1,'khoản',?,?)",
      [
        invoice.id,
        invoice.title || "Khoản thu",
        invoice.amount,
        invoice.amount,
      ],
    );
  }
  console.log("[ResiHub] Database schema checked and updated.");
}

const port = process.env.PORT || 4000;
ensureRuntimeSchema()
  .then(() => {
    app.listen(port, () =>
      console.log(`ResiHub API running at http://localhost:${port}`),
    );
  })
  .catch((error) => {
    console.error("[ResiHub migration failed]", error);
    process.exit(1);
  });
