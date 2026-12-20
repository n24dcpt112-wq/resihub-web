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
  console.error("ResiHub API:", e?.code || "", e?.message || e);
  if (e?.code === "ER_DUP_ENTRY")
    return res
      .status(409)
      .json({
        message:
          "Dữ liệu đã tồn tại. Kiểm tra email, số điện thoại hoặc mã căn hộ.",
      });
  if (["ER_ROW_IS_REFERENCED_2", "ER_NO_REFERENCED_ROW_2"].includes(e?.code))
    return res
      .status(409)
      .json({
        message:
          "Dữ liệu đang được liên kết với mục khác nên chưa thể xóa hoặc thay đổi.",
      });
  res.status(500).json({ message: "Có lỗi máy chủ. Vui lòng thử lại." });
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
      "SELECT i.title invoice_code,a.code apartment_code,i.title period,i.amount,i.due_date,i.status FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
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
      "SELECT p.transaction_code,i.title,a.code apartment_code,p.amount,p.payment_method method,'success' status,p.paid_at FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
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
    if (!full_name || (!email && !phone) || !password || password.length < 8)
      return res.status(400).json({
        message:
          "Nhập họ tên, email hoặc số điện thoại và mật khẩu tối thiểu 8 ký tự.",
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
          "SELECT COUNT(*) total,SUM(status='unpaid') unpaid,COALESCE(SUM(CASE WHEN status='unpaid' THEN amount ELSE 0 END),0) debt FROM invoices WHERE apartment_id=?",
          [u.apartment_id || 0],
        )
      )[0];
      const issues = (
        await query(
          "SELECT COUNT(*) total,SUM(status IN ('pending','processing')) open FROM issues WHERE user_id=?",
          [id],
        )
      )[0];
      return res.json({
        user: safeUser(u),
        apartment: u.code
          ? {
              code: u.code,
              building: u.building,
              floor_no: u.floor_no,
              area: u.area,
            }
          : null,
        members: await query(
          "SELECT id,full_name,phone,email FROM users WHERE apartment_id=? AND status='active' ORDER BY id",
          [u.apartment_id || 0],
        ),
        invoices: inv,
        issues,
        recentIssues: await query(
          "SELECT CONCAT('RA-',id) issue_code,title category,status,created_at FROM issues WHERE user_id=? ORDER BY id DESC LIMIT 4",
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
          "SELECT i.*,CONCAT('RA-',i.id) issue_code,i.title category,u.full_name resident_name,a.code apartment_code FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id WHERE i.status IN ('pending','processing') ORDER BY i.id DESC",
        ),
      });
    const [residents, apartments, unpaid, paid, issues, staff] =
      await Promise.all([
        query(
          "SELECT COUNT(*) n FROM users WHERE role='resident' AND status='active'",
        ),
        query("SELECT COUNT(*) n FROM apartments"),
        query(
          "SELECT COALESCE(SUM(amount),0) n FROM invoices WHERE status='unpaid'",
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
        "SELECT CONCAT('RA-',i.id) issue_code,i.title category,i.status,i.priority,u.full_name resident FROM issues i JOIN users u ON u.id=i.user_id ORDER BY i.id DESC LIMIT 6",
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
    res.json(
      await query(
        "SELECT u.id,u.full_name,u.email,u.phone,u.role,u.status,u.apartment_id,u.created_at,a.code apartment_code FROM users u LEFT JOIN apartments a ON a.id=u.apartment_id ORDER BY u.id DESC",
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/users/:id/status", allow("manager"), async (req, res) => {
  try {
    const { status } = req.body;
    if (!["active", "rejected", "disabled"].includes(status))
      return res.status(400).json({ message: "Trạng thái không hợp lệ." });
    if (+req.params.id === +req.user.id)
      return res
        .status(400)
        .json({ message: "Không thể tự đổi trạng thái tài khoản." });
    const r = await query("UPDATE users SET status=? WHERE id=?", [
      status,
      req.params.id,
    ]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    res.json({ message: "Đã cập nhật trạng thái tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/users", allow("manager"), async (req, res) => {
  try {
    const { full_name, email, phone, password, role, apartment_id, specialty } =
      req.body;
    if (
      !String(full_name || "").trim() ||
      (!email && !phone) ||
      String(password || "").length < 8
    )
      return res
        .status(400)
        .json({
          message:
            "Nhập họ tên, email hoặc số điện thoại và mật khẩu tối thiểu 8 ký tự.",
        });
    if (!["resident", "manager", "technician"].includes(role || "resident"))
      return res.status(400).json({ message: "Vai trò không hợp lệ." });
    const r = await query(
      "INSERT INTO users(full_name,email,phone,password_hash,role,status,apartment_id) VALUES(?,?,?,?,?,'active',?)",
      [
        full_name.trim(),
        email || null,
        phone || null,
        await bcrypt.hash(password, 12),
        role || "resident",
        apartment_id || null,
      ],
    );
    if (role === "technician")
      await query(
        "INSERT INTO staff_profiles(user_id,position,department) VALUES(?,?,?)",
        [r.insertId, specialty || "Nhân viên kỹ thuật", "Kỹ thuật"],
      );
    res.status(201).json({ message: "Đã tạo tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/users/:id", allow("manager"), async (req, res) => {
  try {
    const { full_name, email, phone, apartment_id } = req.body;
    if (!String(full_name || "").trim() || (!email && !phone))
      return res
        .status(400)
        .json({ message: "Cần họ tên và email hoặc số điện thoại." });
    const r = await query(
      "UPDATE users SET full_name=?,email=?,phone=?,apartment_id=? WHERE id=?",
      [
        full_name.trim(),
        email || null,
        phone || null,
        apartment_id || null,
        req.params.id,
      ],
    );
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    res.json({ message: "Đã cập nhật thông tin tài khoản." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/users/:id", allow("manager"), async (req, res) => {
  try {
    if (+req.params.id === +req.user.id)
      return res
        .status(400)
        .json({ message: "Không thể vô hiệu hóa tài khoản đang đăng nhập." });
    const r = await query("UPDATE users SET status='disabled' WHERE id=?", [
      req.params.id,
    ]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy tài khoản." });
    res.json({ message: "Đã chuyển tài khoản sang ngừng hoạt động." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/apartments", auth, async (req, res) => {
  try {
    let sql =
      "SELECT a.*,COUNT(u.id) residents FROM apartments a LEFT JOIN users u ON u.apartment_id=a.id AND u.status='active'";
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
    if (!code || !Number(floor_no) || Number(area) <= 0)
      return res
        .status(400)
        .json({ message: "Nhập mã căn hộ, tầng và diện tích hợp lệ." });
    await query(
      "INSERT INTO apartments(code,building,floor_no,area,status) VALUES(?,?,?,?,?)",
      [
        code,
        building || "Tòa A",
        floor_no,
        area,
        ["occupied", "vacant", "maintenance"].includes(status)
          ? status
          : "vacant",
      ],
    );
    res.status(201).json({ message: "Đã thêm căn hộ." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/apartments/:id", allow("manager"), async (req, res) => {
  try {
    const { code, building, floor_no, area, status } = req.body;
    const r = await query(
      "UPDATE apartments SET code=?,building=?,floor_no=?,area=?,status=? WHERE id=?",
      [code, building || "Tòa A", floor_no, area, status, req.params.id],
    );
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy căn hộ." });
    res.json({ message: "Đã cập nhật căn hộ." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/apartments/:id", allow("manager"), async (req, res) => {
  try {
    const [u] = await query(
      "SELECT COUNT(*) n FROM users WHERE apartment_id=?",
      [req.params.id],
    );
    const [i] = await query(
      "SELECT COUNT(*) n FROM invoices WHERE apartment_id=?",
      [req.params.id],
    );
    if (u.n || i.n)
      return res
        .status(409)
        .json({
          message: "Căn hộ đang có cư dân hoặc hóa đơn, không thể xóa.",
        });
    const r = await query("DELETE FROM apartments WHERE id=?", [req.params.id]);
    if (!r.affectedRows)
      return res.status(404).json({ message: "Không tìm thấy căn hộ." });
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
    res.status(201).json({ message: "Đã lưu danh mục phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/fees/:id", allow("manager"), async (req, res) => {
  try {
    const { name, unit_price, unit, description, active } = req.body;
    if (!name || Number(unit_price) <= 0)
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
  const c = await pool.getConnection();
  try {
    const { period, due_date } = req.body;
    if (!period || !due_date)
      return res.status(400).json({ message: "Chọn kỳ và hạn thanh toán." });
    await c.beginTransaction();
    const [apts] = await c.query(
      "SELECT id,area FROM apartments WHERE status='occupied'",
    );
    const [fees] = await c.query("SELECT * FROM fees WHERE active=1");
    let count = 0;
    for (const a of apts) {
      const [exists] = await c.query(
        "SELECT id FROM invoices WHERE apartment_id=? AND title=?",
        [a.id, period],
      );
      if (exists.length) continue;
      let total = 0;
      const pm = String(period).match(/^(\d{1,2})[\/.-](\d{4})$/);
      const monthKey = pm
        ? `${pm[2]}-${pm[1].padStart(2, "0")}`
        : String(period).slice(0, 7);
      for (const f of fees) {
        let qty = 1;
        const fname = String(f.name).toLowerCase();
        if (
          String(f.unit).toLowerCase().includes("m2") ||
          String(f.unit).includes("m²")
        )
          qty = Number(a.area);
        if (fname.includes("điện") || fname.includes("nước")) {
          const mt = fname.includes("điện") ? "electricity" : "water";
          const [mr] = await c.query(
            "SELECT new_value-old_value usage FROM meter_readings WHERE apartment_id=? AND meter_type=? AND DATE_FORMAT(reading_date,'%Y-%m')=? ORDER BY id DESC LIMIT 1",
            [a.id, mt, monthKey],
          );
          if (mr.length) qty = Number(mr[0].usage || 0);
        }
        total += qty * Number(f.unit_price);
      }
      const [costs] = await c.query(
        "SELECT id,amount FROM issue_costs WHERE applied_invoice_id IS NULL AND issue_id IN (SELECT id FROM issues WHERE apartment_id=?)",
        [a.id],
      );
      for (const x of costs) total += Number(x.amount);
      const [r] = await c.query(
        "INSERT INTO invoices(apartment_id,title,amount,due_date,status) VALUES(?,?,?,?, 'unpaid')",
        [a.id, period, total, due_date],
      );
      if (costs.length)
        await c.query(
          "UPDATE issue_costs SET applied_invoice_id=? WHERE id IN (" +
            costs.map(() => "?").join(",") +
            ")",
          [r.insertId, ...costs.map((x) => x.id)],
        );
      count++;
    }
    await c.commit();
    res.json({ message: `Đã tạo ${count} hóa đơn.`, count, missing: [] });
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
      "SELECT i.*,i.title invoice_code,i.title period,a.code apartment_code,(SELECT u.full_name FROM users u WHERE u.apartment_id=a.id AND u.role='resident' AND u.status='active' LIMIT 1) resident_name FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE i.apartment_id=?";
      p = [u.apartment_id || 0];
    }
    sql += " ORDER BY i.id DESC";
    res.json(await query(sql, p));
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
    if (i.status !== "unpaid") {
      await c.rollback();
      return res.status(400).json({ message: "Hóa đơn không thể thanh toán." });
    }
    const code = "TXN-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    await c.query(
      "INSERT INTO payments(invoice_id,amount,payment_method,transaction_code) VALUES(?,?,?,?)",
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
      "SELECT p.*,p.payment_method method,'success' status,i.title invoice_code,i.title period,a.code apartment_code FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE a.id=?";
      p = [u.apartment_id || 0];
    }
    sql += " ORDER BY p.id DESC";
    res.json(await query(sql, p));
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issues", auth, async (req, res) => {
  try {
    let sql =
      "SELECT i.*,CONCAT('RA-',i.id) issue_code,i.title category,i.title location,u.full_name resident_name,a.code apartment_code,NULL technician_name FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      sql += " WHERE i.user_id=?";
      p = [req.user.id];
    } else if (req.user.role === "technician")
      sql += " WHERE i.status IN ('pending','processing')";
    sql += " ORDER BY i.id DESC";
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
      if (!String(description || "").trim())
        return res.status(400).json({ message: "Nhập mô tả sự cố." });
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      if (!u?.apartment_id)
        return res
          .status(400)
          .json({ message: "Tài khoản chưa được gắn căn hộ." });
      const r = await query(
        "INSERT INTO issues(user_id,apartment_id,title,description,priority) VALUES(?,?,?,?,?)",
        [
          req.user.id,
          u.apartment_id,
          [category, location].filter(Boolean).join(" - ") || "Phản ánh",
          description,
          ["low", "medium", "high"].includes(priority) ? priority : "medium",
        ],
      );
      await query(
        "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
        [r.insertId, req.user.id, "", "pending", "Cư dân gửi phản ánh."],
      );
      res
        .status(201)
        .json({
          message: `Đã gửi phản ánh RA-${r.insertId}`,
          issue_code: `RA-${r.insertId}`,
        });
    } catch (e) {
      fail(res, e);
    }
  },
);
app.patch(
  "/api/issues/:id/status",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      let { status, note, priority } = req.body;
      const map = {
        accepted: "processing",
        in_progress: "processing",
        pending_review: "processing",
        rework: "processing",
        completed: "completed",
        rejected: "rejected",
      };
      status = map[status] || status;
      if (!["pending", "processing", "completed", "rejected"].includes(status))
        return res.status(400).json({ message: "Trạng thái không hợp lệ." });
      const i = (
        await query("SELECT id,status FROM issues WHERE id=?", [req.params.id])
      )[0];
      if (!i)
        return res.status(404).json({ message: "Không tìm thấy phản ánh." });
      const r = await query(
        "UPDATE issues SET status=?,priority=COALESCE(?,priority) WHERE id=?",
        [
          status,
          ["low", "medium", "high"].includes(priority) ? priority : null,
          i.id,
        ],
      );
      await query(
        "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
        [i.id, req.user.id, i.status, status, note || ""],
      );
      res.json({ message: "Đã cập nhật tiến độ phản ánh." });
    } catch (e) {
      fail(res, e);
    }
  },
);
app.patch("/api/issues/:id/cancel", allow("resident"), async (req, res) => {
  try {
    const i = (
      await query("SELECT status FROM issues WHERE id=? AND user_id=?", [
        req.params.id,
        req.user.id,
      ])
    )[0];
    if (!i || i.status !== "pending")
      return res
        .status(400)
        .json({ message: "Chỉ hủy được phản ánh đang chờ." });
    await query("UPDATE issues SET status='rejected' WHERE id=?", [
      req.params.id,
    ]);
    await query(
      "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
      [
        req.params.id,
        req.user.id,
        "pending",
        "rejected",
        "Cư dân đã hủy phản ánh.",
      ],
    );
    res.json({ message: "Đã hủy phản ánh." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/issues/:id/review", allow("resident"), async (req, res) => {
  try {
    const i = (
      await query("SELECT status FROM issues WHERE id=? AND user_id=?", [
        req.params.id,
        req.user.id,
      ])
    )[0];
    if (!i || i.status !== "completed")
      return res
        .status(400)
        .json({ message: "Chỉ đánh giá phản ánh đã hoàn thành." });
    const rating = Number(req.body.rating);
    if (rating < 1 || rating > 5)
      return res.status(400).json({ message: "Đánh giá từ 1 đến 5 sao." });
    await query(
      "INSERT INTO issue_logs(issue_id,user_id,old_status,new_status,note) VALUES(?,?,?,?,?)",
      [
        req.params.id,
        req.user.id,
        "completed",
        "completed",
        `Đánh giá ${rating}/5: ${req.body.review || ""}`,
      ],
    );
    res.json({ message: "Cảm ơn đánh giá của bạn." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issue-logs/:id", auth, async (req, res) => {
  try {
    const i = (
      await query("SELECT user_id FROM issues WHERE id=?", [req.params.id])
    )[0];
    if (!i)
      return res.status(404).json({ message: "Không tìm thấy phản ánh." });
    if (
      req.user.role === "resident" &&
      Number(i.user_id) !== Number(req.user.id)
    )
      return res.status(403).json({ message: "Không có quyền xem phản ánh." });
    res.json(
      await query(
        "SELECT l.*,l.new_status action,u.full_name actor_name FROM issue_logs l LEFT JOIN users u ON u.id=l.user_id WHERE l.issue_id=? ORDER BY l.id",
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
app.get(
  "/api/meter-readings",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      let sql =
        "SELECT m.*,m.meter_type utility_type,DATE_FORMAT(m.reading_date,'%m/%Y') period,m.old_value start_reading,m.new_value end_reading,(m.new_value-m.old_value) usage,m.note notes,a.code apartment_code,u.full_name technician_name FROM meter_readings m JOIN apartments a ON a.id=m.apartment_id LEFT JOIN users u ON u.id=m.user_id";
      let p = [];
      if (req.user.role === "technician") {
        sql += " WHERE m.user_id=?";
        p = [req.user.id];
      }
      sql += " ORDER BY m.id DESC";
      res.json(await query(sql, p));
    } catch (e) {
      fail(res, e);
    }
  },
);
app.post("/api/meter-readings", allow("technician"), async (req, res) => {
  try {
    const {
      apartment_id,
      utility_type,
      meter_type,
      start_reading,
      end_reading,
      old_value,
      new_value,
      reading_date,
      period,
      notes,
      note,
    } = req.body;
    const type = meter_type || utility_type,
      old = Number(old_value ?? start_reading),
      v = Number(new_value ?? end_reading),
      rawPeriod = String(period || ""),
      match = rawPeriod.match(/^(\d{1,2})[\/.-](\d{4})$/),
      date =
        reading_date ||
        (match
          ? `${match[2]}-${match[1].padStart(2, "0")}-01`
          : /^\d{4}-\d{2}$/.test(rawPeriod)
            ? rawPeriod + "-01"
            : null);
    if (
      !apartment_id ||
      !["electricity", "water"].includes(type) ||
      !date ||
      !Number.isFinite(old) ||
      !Number.isFinite(v) ||
      old < 0 ||
      v < old
    )
      return res
        .status(400)
        .json({
          message: "Kiểm tra loại chỉ số, ngày ghi nhận và chỉ số đầu/cuối.",
        });
    await query(
      "INSERT INTO meter_readings(apartment_id,user_id,meter_type,old_value,new_value,reading_date,note) VALUES(?,?,?,?,?,?,?)",
      [apartment_id, req.user.id, type, old, v, date, note || notes || ""],
    );
    res.status(201).json({ message: "Đã lưu chỉ số điện/nước." });
  } catch (e) {
    fail(res, e);
  }
});
app.get(
  "/api/issue-costs",
  allow("manager", "technician"),
  async (req, res) => {
    try {
      let sql =
        "SELECT c.*,c.description reason,c.amount total_cost,CONCAT('RA-',i.id) issue_code,i.apartment_id,a.code apartment_code,u.full_name technician_name FROM issue_costs c JOIN issues i ON i.id=c.issue_id LEFT JOIN apartments a ON a.id=i.apartment_id LEFT JOIN users u ON u.id=c.created_by";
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
  },
);
app.post("/api/issues/:id/costs", allow("technician"), async (req, res) => {
  try {
    const i = (
      await query("SELECT id FROM issues WHERE id=?", [req.params.id])
    )[0];
    if (!i)
      return res.status(404).json({ message: "Không tìm thấy phản ánh." });
    const amount = Number(req.body.amount ?? req.body.other_cost ?? 0),
      description = req.body.description || req.body.reason || "Chi phí xử lý";
    if (!Number.isFinite(amount) || amount < 0)
      return res.status(400).json({ message: "Số tiền không hợp lệ." });
    await query(
      "INSERT INTO issue_costs(issue_id,description,amount,created_by) VALUES(?,?,?,?)",
      [i.id, description, amount, req.user.id],
    );
    res.status(201).json({ message: "Đã lưu báo cáo chi phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/issue-costs/:id/review", allow("manager"), async (req, res) => {
  try {
    const r = await query("SELECT id FROM issue_costs WHERE id=?", [
      req.params.id,
    ]);
    if (!r.length)
      return res.status(404).json({ message: "Không tìm thấy chi phí." });
    res.json({ message: "Đã ghi nhận xác nhận chi phí." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/announcements", auth, async (req, res) => {
  try {
    res.json(
      await query(
        "SELECT a.*,u.full_name author,(r.id IS NOT NULL) is_read FROM announcements a LEFT JOIN users u ON u.id=a.author_id LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=? WHERE a.status='published' ORDER BY a.id DESC",
        [req.user.id],
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/announcements", allow("manager"), async (req, res) => {
  try {
    const { title, content } = req.body;
    if (!title || !content)
      return res
        .status(400)
        .json({ message: "Nhập tiêu đề và nội dung thông báo." });
    await query(
      "INSERT INTO announcements(title,content,author_id,status) VALUES(?,?,?,'published')",
      [title, content, req.user.id],
    );
    res.status(201).json({ message: "Đã phát hành thông báo." });
  } catch (e) {
    fail(res, e);
  }
});
app.delete("/api/announcements/:id", allow("manager"), async (req, res) => {
  try {
    await query("DELETE FROM announcement_reads WHERE announcement_id=?", [
      req.params.id,
    ]);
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
    await query(
      "INSERT IGNORE INTO announcement_reads(announcement_id,user_id) VALUES(?,?)",
      [req.params.id, req.user.id],
    );
    res.json({ message: "Đã đánh dấu đã đọc." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/expenses", allow("manager"), async (req, res) => {
  try {
    res.json(
      await query(
        "SELECT e.*,e.title category,e.created_at spent_on,u.full_name creator FROM expenses e LEFT JOIN users u ON u.id=e.created_by ORDER BY e.id DESC",
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/expenses", allow("manager"), async (req, res) => {
  try {
    const { title, category, description, amount } = req.body;
    if (!(title || category) || Number(amount) <= 0)
      return res.status(400).json({ message: "Kiểm tra thông tin khoản chi." });
    await query(
      "INSERT INTO expenses(title,amount,category,description,created_by) VALUES(?,?,?,?,?)",
      [
        title || category,
        amount,
        category || "Khác",
        description || "",
        req.user.id,
      ],
    );
    res.status(201).json({ message: "Đã lưu khoản chi." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/amenities", auth, async (req, res) => {
  try {
    res.json(await query("SELECT * FROM amenities ORDER BY name"));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/amenities", allow("manager"), async (req, res) => {
  try {
    const { name, description, location } = req.body;
    if (!name) return res.status(400).json({ message: "Nhập tên tiện ích." });
    await query(
      "INSERT INTO amenities(name,description,location,status) VALUES(?,?,?,'available')",
      [name, description || "", location || ""],
    );
    res.status(201).json({ message: "Đã thêm tiện ích." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/amenities/:id", allow("manager"), async (req, res) => {
  try {
    const { name, description, location, status } = req.body;
    if (!name) return res.status(400).json({ message: "Nhập tên tiện ích." });
    const r = await query(
      "UPDATE amenities SET name=?,description=?,location=?,status=? WHERE id=?",
      [
        name,
        description || "",
        location || "",
        ["available", "maintenance", "unavailable"].includes(status)
          ? status
          : "available",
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
app.get("/api/reports", allow("manager"), async (req, res) => {
  try {
    const [paid] = await pool.query(
      "SELECT COALESCE(SUM(amount),0) total FROM payments",
    );
    const [unpaid] = await pool.query(
      "SELECT COALESCE(SUM(amount),0) total FROM invoices WHERE status='unpaid'",
    );
    const [expenses] = await pool.query(
      "SELECT COALESCE(SUM(amount),0) total FROM expenses",
    );
    const byIssue = await query(
      "SELECT status,COUNT(*) count FROM issues GROUP BY status",
    );
    const byMonth = await query(
      "SELECT DATE_FORMAT(paid_at,'%m/%Y') month,SUM(amount) revenue FROM payments WHERE paid_at>=DATE_SUB(CURDATE(),INTERVAL 6 MONTH) GROUP BY DATE_FORMAT(paid_at,'%Y-%m'),DATE_FORMAT(paid_at,'%m/%Y') ORDER BY MIN(paid_at)",
    );
    res.json({
      revenue: paid[0].total,
      debt: unpaid[0].total,
      expenses: expenses[0].total,
      balance: paid[0].total - expenses[0].total,
      byIssue,
      byMonth,
    });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/export/invoices", auth, async (req, res) => {
  try {
    let sql =
      "SELECT i.title,a.code apartment_code,i.title period,i.amount,i.due_date,i.status FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE i.apartment_id=?";
      p = [u.apartment_id || 0];
    } else if (req.user.role !== "manager")
      return res.status(403).json({ message: "Không có quyền xuất hóa đơn." });
    sql += " ORDER BY i.id DESC";
    const rows = await query(sql, p);
    sendCsv(
      res,
      "danh-sach-hoa-don.csv",
      ["Hóa đơn", "Căn hộ", "Kỳ", "Số tiền", "Hạn thanh toán", "Trạng thái"],
      rows.map((x) => [
        x.title,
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
      "SELECT p.transaction_code,i.title invoice_code,a.code apartment_code,p.amount,p.payment_method method,p.paid_at FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
    let p = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE a.id=?";
      p = [u.apartment_id || 0];
    } else if (req.user.role !== "manager")
      return res
        .status(403)
        .json({ message: "Không có quyền xuất giao dịch." });
    sql += " ORDER BY p.id DESC";
    const rows = await query(sql, p);
    sendCsv(
      res,
      "lich-su-thanh-toan.csv",
      [
        "Mã giao dịch",
        "Hóa đơn",
        "Căn hộ",
        "Số tiền",
        "Phương thức",
        "Ngày thanh toán",
      ],
      rows.map((x) => [
        x.transaction_code,
        x.invoice_code,
        x.apartment_code,
        x.amount,
        x.method,
        x.paid_at,
      ]),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  res.status(status).json({ message: err.message || "Dữ liệu không hợp lệ." });
});
const port = process.env.PORT || 4000;
app.listen(port, () =>
  console.log(`ResiHub API running at http://localhost:${port}`),
);
