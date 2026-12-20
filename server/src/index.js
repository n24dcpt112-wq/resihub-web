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
  console.error(e);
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
      "SELECT i.invoice_code,a.code apartment_code,i.period,i.amount,i.due_date,i.status FROM invoices i JOIN apartments a ON a.id=i.apartment_id";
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
      "SELECT p.transaction_code,i.invoice_code,a.code apartment_code,p.amount,p.method,p.status,p.paid_at FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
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
app.get("/api/summary", async (req, res) => {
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
      const inv = await query(
        "SELECT COUNT(*) total,SUM(status='unpaid') unpaid,COALESCE(SUM(CASE WHEN status='unpaid' THEN amount ELSE 0 END),0) debt FROM invoices WHERE apartment_id=?",
        [u.apartment_id || 0],
      );
      const issues = await query(
        "SELECT COUNT(*) total,SUM(status IN ('pending','accepted','in_progress','rework')) open FROM issues WHERE user_id=?",
        [id],
      );
      res.json({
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
        invoices: inv[0],
        issues: issues[0],
        recentIssues: await query(
          "SELECT issue_code,category,status,created_at FROM issues WHERE user_id=? ORDER BY id DESC LIMIT 4",
          [id],
        ),
        announcements: await query(
          "SELECT a.*,(r.id IS NOT NULL) is_read FROM announcements a LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=? WHERE a.audience IN ('all','resident') ORDER BY a.id DESC LIMIT 5",
          [id],
        ),
      });
    } else if (role === "technician") {
      res.json({
        issues: await query(
          `SELECT i.*,u.full_name resident_name,a.code apartment_code FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id WHERE i.technician_id=? ORDER BY i.id DESC`,
          [id],
        ),
      });
    } else {
      const [residents, apartments, unpaid, paid, issues, staff] =
        await Promise.all([
          query(
            "SELECT COUNT(*) n FROM users WHERE role='resident' AND status='active'",
          ),
          query("SELECT COUNT(*) n FROM apartments"),
          query(
            "SELECT COALESCE(SUM(amount),0) n FROM invoices WHERE status='unpaid'",
          ),
          query(
            "SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='success'",
          ),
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
          "SELECT i.issue_code,i.category,i.status,i.priority,u.full_name resident FROM issues i JOIN users u ON u.id=i.user_id ORDER BY i.id DESC LIMIT 6",
        ),
        latestPayments: await query(
          "SELECT p.amount,p.method,p.paid_at,i.invoice_code FROM payments p JOIN invoices i ON i.id=p.invoice_id ORDER BY p.id DESC LIMIT 5",
        ),
      });
    }
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/users", allow("manager"), async (req, res) => {
  try {
    const rows = await query(
      `SELECT u.id,u.full_name,u.email,u.phone,u.role,u.status,u.created_at,a.code apartment_code FROM users u LEFT JOIN apartments a ON a.id=u.apartment_id ORDER BY u.id DESC`,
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
    const selectedRole = role || "resident";
    if (
      !full_name ||
      (!email && !phone) ||
      !password ||
      String(password).length < 8
    )
      return res.status(400).json({
        message:
          "Nhập họ tên, email hoặc số điện thoại và mật khẩu tối thiểu 8 ký tự.",
      });
    if (!["resident", "manager", "technician"].includes(selectedRole))
      return res
        .status(400)
        .json({ message: "Vai trò tài khoản không hợp lệ." });
    let apartmentId = null;
    if (
      selectedRole === "resident" &&
      apartment_id !== undefined &&
      apartment_id !== null &&
      String(apartment_id).trim() !== ""
    ) {
      apartmentId = Number(apartment_id);
      if (!Number.isInteger(apartmentId) || apartmentId <= 0)
        return res
          .status(400)
          .json({ message: "Vui lòng chọn mã căn hộ hợp lệ." });
      const apartment = await query("SELECT id FROM apartments WHERE id=?", [
        apartmentId,
      ]);
      if (!apartment.length)
        return res
          .status(400)
          .json({
            message:
              "Mã căn hộ không tồn tại. Hãy chọn căn hộ trong danh sách.",
          });
    }
    const r = await query(
      "INSERT INTO users(full_name,email,phone,password_hash,role,status,apartment_id) VALUES(?,?,?,?,?,'active',?)",
      [
        String(full_name).trim(),
        email ? String(email).trim().toLowerCase() : null,
        phone || null,
        await bcrypt.hash(password, 12),
        selectedRole,
        apartmentId,
      ],
    );
    if (selectedRole === "technician")
      await query(
        "INSERT INTO staff_profiles(user_id,position,department,hire_date) VALUES(?,?,?,CURDATE())",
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
        String(full_name).trim(),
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
        "SELECT COUNT(*) n FROM invoices WHERE apartment_id=? AND status='unpaid'",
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
      "SELECT COUNT(*) n FROM invoices WHERE apartment_id=? AND status='unpaid'",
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
  const c = await pool.getConnection();
  try {
    const { period, due_date } = req.body;
    if (!period || !due_date || Number.isNaN(Date.parse(due_date)))
      return res
        .status(400)
        .json({ message: "Chọn kỳ và hạn thanh toán hợp lệ." });
    await c.beginTransaction();
    const [apartments] = await c.query(
      "SELECT id,code,area FROM apartments WHERE status='occupied'",
    );
    const [fees] = await c.query(
      "SELECT id,name,unit_price,unit FROM fees WHERE active=1 ORDER BY id",
    );
    if (!fees.length || !apartments.length)
      throw new Error(
        "Chưa có căn hộ đang sử dụng hoặc danh mục phí đang hoạt động.",
      );
    let count = 0;
    const missing = [];
    for (const apt of apartments) {
      const [exists] = await c.query(
        "SELECT id FROM invoices WHERE apartment_id=? AND period=?",
        [apt.id, period],
      );
      if (exists.length) continue;
      const details = [];
      let incomplete = false;
      for (const fee of fees) {
        const name = String(fee.name).toLowerCase();
        let quantity = 1;
        if (name.includes("điện") || name.includes("nước")) {
          const utility = name.includes("điện") ? "electricity" : "water";
          const [readings] = await c.query(
            "SELECT usage FROM meter_readings WHERE apartment_id=? AND utility_type=? AND period=? LIMIT 1",
            [apt.id, utility, period],
          );
          if (!readings.length) {
            incomplete = true;
            missing.push(
              `${apt.code} (${utility === "electricity" ? "điện" : "nước"})`,
            );
            break;
          }
          quantity = Number(readings[0].usage);
        } else if (
          String(fee.unit || "")
            .toLowerCase()
            .includes("m²") ||
          String(fee.unit || "")
            .toLowerCase()
            .includes("m2")
        )
          quantity = Number(apt.area);
        const amount = quantity * Number(fee.unit_price);
        details.push({
          name: fee.name,
          quantity,
          unit: fee.unit,
          unit_price: Number(fee.unit_price),
          amount,
        });
      }
      if (incomplete) continue;
      const [approvedCosts] = await c.query(
        `SELECT c.id,c.total_cost,c.reason,i.issue_code FROM issue_costs c JOIN issues i ON i.id=c.issue_id WHERE i.apartment_id=? AND c.status='approved' AND c.applied_invoice_id IS NULL`,
        [apt.id],
      );
      for (const cost of approvedCosts)
        details.push({
          name: "Chi phí sự cố " + cost.issue_code,
          quantity: 1,
          unit: "khoản",
          unit_price: Number(cost.total_cost),
          amount: Number(cost.total_cost),
          note: cost.reason,
          issue_cost_id: cost.id,
        });
      const total = details.reduce((sum, item) => sum + item.amount, 0);
      const code =
        "INV-" +
        period.replace(/\W/g, "") +
        "-" +
        String(apt.id).padStart(4, "0");
      const [invoiceResult] = await c.query(
        "INSERT INTO invoices(invoice_code,apartment_id,period,amount,due_date,details) VALUES(?,?,?,?,?,?)",
        [code, apt.id, period, total, due_date, JSON.stringify(details)],
      );
      if (approvedCosts.length)
        await c.query(
          `UPDATE issue_costs SET applied_invoice_id=? WHERE id IN (${approvedCosts.map(() => "?").join(",")})`,
          [invoiceResult.insertId, ...approvedCosts.map((x) => x.id)],
        );
      count++;
    }
    await c.commit();
    const uniqueMissing = [...new Set(missing)];
    res.json({
      message: `Đã tạo ${count} hóa đơn.${uniqueMissing.length ? ` Còn thiếu chỉ số tại: ${uniqueMissing.join(", ")}.` : ""}`,
      count,
      missing: uniqueMissing,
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
    let sql = `SELECT i.*,a.code apartment_code, (SELECT u.full_name FROM users u WHERE u.apartment_id=a.id AND u.role='resident' AND u.status='active' LIMIT 1) resident_name FROM invoices i JOIN apartments a ON a.id=i.apartment_id`;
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
    const { method } = req.body;
    await c.beginTransaction();
    const [rows] = await c.query(
      "SELECT i.*,i.apartment_id invoice_apartment_id,u.apartment_id resident_apartment_id FROM invoices i JOIN users u ON u.id=? WHERE i.id=? FOR UPDATE",
      [req.user.id, req.params.id],
    );
    const i = rows[0];
    if (
      !i ||
      Number(i.invoice_apartment_id) !== Number(i.resident_apartment_id)
    )
      return res.status(404).json({ message: "Không tìm thấy hóa đơn." });
    if (
      i.status !== "unpaid" ||
      new Date(i.due_date).toISOString().slice(0, 10) <
        new Date().toISOString().slice(0, 10)
    )
      return res.status(400).json({ message: "Hóa đơn không thể thanh toán." });
    const code = "TXN-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    await c.query(
      "INSERT INTO payments(invoice_id,amount,method,transaction_code,status) VALUES(?,?,?,?, 'success')",
      [i.id, i.amount, method || "Chuyển khoản QR", code],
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
      "SELECT p.*,i.invoice_code,i.period,a.code apartment_code FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN apartments a ON a.id=i.apartment_id";
    let params = [];
    if (req.user.role === "resident") {
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      sql += " WHERE a.id=?";
      params = [u.apartment_id || 0];
    }
    sql += " ORDER BY p.id DESC";
    res.json(await query(sql, params));
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issues", auth, async (req, res) => {
  try {
    let sql = `SELECT i.*,u.full_name resident_name,a.code apartment_code,t.full_name technician_name FROM issues i JOIN users u ON u.id=i.user_id LEFT JOIN apartments a ON a.id=i.apartment_id LEFT JOIN users t ON t.id=i.technician_id`;
    let p = [];
    if (req.user.role === "resident") {
      sql += " WHERE i.user_id=?";
      p = [req.user.id];
    } else if (req.user.role === "technician") {
      sql += " WHERE i.technician_id=?";
      p = [req.user.id];
    }
    sql +=
      " ORDER BY FIELD(i.priority,'urgent','high','medium','low'),i.id DESC";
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
      if (!category || !location || !description?.trim())
        return res
          .status(400)
          .json({ message: "Vui lòng chọn loại sự cố, vị trí và nhập mô tả." });
      const u = (
        await query("SELECT apartment_id FROM users WHERE id=?", [req.user.id])
      )[0];
      const code = "RA-" + Date.now().toString().slice(-8);
      await query(
        "INSERT INTO issues(issue_code,user_id,apartment_id,category,location,description,image_path,priority) VALUES(?,?,?,?,?,?,?,?)",
        [
          code,
          req.user.id,
          u.apartment_id,
          category,
          location,
          description,
          req.file ? "/uploads/" + req.file.filename : null,
          priority || "medium",
        ],
      );
      res
        .status(201)
        .json({ message: "Đã gửi phản ánh " + code, issue_code: code });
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
      const { status, note, technician_id, priority, expected_date, result } =
        req.body;
      const i = (
        await query("SELECT * FROM issues WHERE id=?", [req.params.id])
      )[0];
      if (!i)
        return res.status(404).json({ message: "Không tìm thấy phản ánh." });
      if (
        req.user.role === "technician" &&
        Number(i.technician_id) !== Number(req.user.id)
      )
        return res
          .status(403)
          .json({ message: "Công việc không thuộc phân công của bạn." });
      if (
        status === "pending_review" &&
        req.user.role === "technician" &&
        !String(result || "").trim()
      )
        return res.status(400).json({
          message: "Vui lòng nhập kết quả xử lý trước khi hoàn thành.",
        });
      if (
        status === "pending_review" &&
        req.user.role === "technician" &&
        !req.file
      )
        return res.status(400).json({
          message:
            "Vui lòng đính kèm ảnh sau khi xử lý để Ban quản lý nghiệm thu.",
        });
      if (
        ["rejected", "rework"].includes(status) &&
        req.user.role === "manager" &&
        !String(note || "").trim()
      )
        return res.status(400).json({
          message: "Vui lòng nhập lý do từ chối hoặc yêu cầu xử lý lại.",
        });
      const valid =
        req.user.role === "manager"
          ? ["accepted", "rejected", "rework", "in_progress", "completed"]
          : ["in_progress", "pending_review"];
      if (!valid.includes(status))
        return res.status(400).json({ message: "Trạng thái không hợp lệ." });
      if (
        req.user.role === "manager" &&
        status === "accepted" &&
        i.status !== "pending"
      )
        return res
          .status(400)
          .json({ message: "Chỉ tiếp nhận phản ánh đang chờ." });
      if (
        req.user.role === "manager" &&
        ["rejected"].includes(status) &&
        i.status !== "pending"
      )
        return res
          .status(400)
          .json({ message: "Chỉ từ chối phản ánh đang chờ." });
      if (
        req.user.role === "manager" &&
        ["rework", "completed"].includes(status) &&
        i.status !== "pending_review"
      )
        return res.status(400).json({
          message:
            "Chỉ nghiệm thu hoặc yêu cầu làm lại khi nhân viên đã gửi nghiệm thu.",
        });
      if (
        req.user.role === "technician" &&
        status === "in_progress" &&
        !["accepted", "rework", "in_progress"].includes(i.status)
      )
        return res
          .status(400)
          .json({ message: "Công việc chưa ở trạng thái có thể tiếp nhận." });
      if (
        req.user.role === "technician" &&
        status === "pending_review" &&
        i.status !== "in_progress"
      )
        return res.status(400).json({
          message:
            "Cần chuyển công việc sang đang xử lý trước khi gửi nghiệm thu.",
        });
      if (
        req.user.role === "manager" &&
        status === "accepted" &&
        !technician_id
      )
        return res
          .status(400)
          .json({ message: "Chọn nhân viên kỹ thuật để phân công." });
      if (technician_id) {
        const t = (
          await query(
            "SELECT id FROM users WHERE id=? AND role='technician' AND status='active'",
            [technician_id],
          )
        )[0];
        if (!t)
          return res
            .status(400)
            .json({ message: "Nhân viên kỹ thuật không hợp lệ." });
      }
      await query(
        "UPDATE issues SET status=?,technician_id=COALESCE(?,technician_id),priority=COALESCE(?,priority),expected_date=COALESCE(?,expected_date),result=COALESCE(?,result),after_image=COALESCE(?,after_image),reject_reason=? WHERE id=?",
        [
          status,
          technician_id || null,
          priority || null,
          expected_date || null,
          result || null,
          req.file ? "/uploads/" + req.file.filename : null,
          status === "rejected" || status === "rework" ? note || null : null,
          i.id,
        ],
      );
      await query(
        "INSERT INTO issue_logs(issue_id,actor_id,action,note) VALUES(?,?,?,?)",
        [i.id, req.user.id, status, note || result || ""],
      );
      res.json({ message: "Đã cập nhật tiến độ phản ánh." });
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
        .json({ message: "Chỉ được hủy phản ánh đang chờ tiếp nhận." });
    await query(
      "INSERT INTO issue_logs(issue_id,actor_id,action,note) VALUES(?,?,?,?)",
      [req.params.id, req.user.id, "cancelled", "Cư dân đã hủy phản ánh."],
    );
    res.json({ message: "Đã hủy phản ánh." });
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/issues/:id/review", allow("resident"), async (req, res) => {
  try {
    const { rating, review } = req.body;
    if (rating < 1 || rating > 5)
      return res.status(400).json({ message: "Đánh giá từ 1 đến 5 sao." });
    const r = await query(
      "UPDATE issues SET rating=?,review=? WHERE id=? AND user_id=? AND status='completed'",
      [rating, review || "", req.params.id, req.user.id],
    );
    if (!r.affectedRows)
      return res
        .status(400)
        .json({ message: "Chỉ đánh giá phản ánh đã hoàn thành." });
    await query(
      "INSERT INTO issue_logs(issue_id,actor_id,action,note) VALUES(?,?,?,?)",
      [
        req.params.id,
        req.user.id,
        "reviewed",
        `Đánh giá ${rating}/5: ${review || ""}`,
      ],
    );
    res.json({ message: "Cảm ơn đánh giá của bạn." });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/issue-logs/:id", auth, async (req, res) => {
  try {
    const issue = (
      await query("SELECT user_id,technician_id FROM issues WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!issue)
      return res.status(404).json({ message: "Không tìm thấy phản ánh." });
    if (
      req.user.role === "resident" &&
      Number(issue.user_id) !== Number(req.user.id)
    )
      return res
        .status(403)
        .json({ message: "Bạn không có quyền xem phản ánh này." });
    if (
      req.user.role === "technician" &&
      Number(issue.technician_id) !== Number(req.user.id)
    )
      return res
        .status(403)
        .json({ message: "Công việc không thuộc phân công của bạn." });
    res.json(
      await query(
        "SELECT l.*,u.full_name actor_name FROM issue_logs l JOIN users u ON u.id=l.actor_id WHERE issue_id=? ORDER BY l.id",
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
app.get("/api/meter-readings", async (req, res) => {
  try {
    if (!["manager", "technician"].includes(req.user.role))
      return res
        .status(403)
        .json({ message: "Bạn không có quyền xem chỉ số." });
    let sql =
      "SELECT m.*,a.code apartment_code,u.full_name technician_name FROM meter_readings m JOIN apartments a ON a.id=m.apartment_id JOIN users u ON u.id=m.technician_id";
    let p = [];
    if (req.user.role === "technician") {
      sql += " WHERE m.technician_id=?";
      p = [req.user.id];
    }
    sql += " ORDER BY m.id DESC";
    res.json(await query(sql, p));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/meter-readings", allow("technician"), async (req, res) => {
  try {
    const {
      apartment_id,
      utility_type,
      period,
      start_reading,
      end_reading,
      notes,
    } = req.body;
    const start = Number(start_reading),
      end = Number(end_reading);
    if (
      !apartment_id ||
      !["electricity", "water"].includes(utility_type) ||
      !period ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start
    )
      return res.status(400).json({
        message:
          "Kiểm tra loại chỉ số, kỳ ghi nhận và chỉ số đầu/cuối (cuối kỳ phải lớn hơn hoặc bằng đầu kỳ).",
      });
    await query(
      "INSERT INTO meter_readings(technician_id,apartment_id,utility_type,period,start_reading,end_reading,usage,notes) VALUES(?,?,?,?,?,?,?,?)",
      [
        req.user.id,
        apartment_id,
        utility_type,
        period,
        start,
        end,
        end - start,
        notes || "",
      ],
    );
    res.status(201).json({ message: "Đã lưu chỉ số điện/nước." });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ message: "Căn hộ đã có chỉ số cho loại dịch vụ và kỳ này." });
    fail(res, e);
  }
});
app.get("/api/issue-costs", async (req, res) => {
  try {
    if (!["manager", "technician"].includes(req.user.role))
      return res
        .status(403)
        .json({ message: "Bạn không có quyền xem báo cáo chi phí." });
    let sql =
      "SELECT c.*,i.issue_code,i.apartment_id,a.code apartment_code,u.full_name technician_name FROM issue_costs c JOIN issues i ON i.id=c.issue_id LEFT JOIN apartments a ON a.id=i.apartment_id JOIN users u ON u.id=c.technician_id";
    let p = [];
    if (req.user.role === "technician") {
      sql += " WHERE c.technician_id=?";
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
    const issue = (
      await query("SELECT id,technician_id FROM issues WHERE id=?", [
        req.params.id,
      ])
    )[0];
    if (!issue || Number(issue.technician_id) !== Number(req.user.id))
      return res
        .status(403)
        .json({ message: "Bạn không được báo chi phí cho công việc này." });
    const { reason, materials, other_cost } = req.body;
    const list = Array.isArray(materials) ? materials : [];
    const valid = list.every(
      (x) =>
        String(x.name || "").trim() &&
        Number(x.quantity) > 0 &&
        Number(x.unit_price) >= 0,
    );
    const other = Number(other_cost || 0);
    if (
      !String(reason || "").trim() ||
      !valid ||
      !Number.isFinite(other) ||
      other < 0
    )
      return res
        .status(400)
        .json({ message: "Thông tin lý do, vật tư hoặc chi phí chưa hợp lệ." });
    const total =
      list.reduce((s, x) => s + Number(x.quantity) * Number(x.unit_price), 0) +
      other;
    await query(
      "INSERT INTO issue_costs(issue_id,technician_id,reason,materials,other_cost,total_cost) VALUES(?,?,?,?,?,?)",
      [issue.id, req.user.id, reason, JSON.stringify(list), other, total],
    );
    res
      .status(201)
      .json({ message: "Đã gửi báo cáo chi phí chờ Ban quản lý duyệt." });
  } catch (e) {
    fail(res, e);
  }
});
app.patch("/api/issue-costs/:id/review", allow("manager"), async (req, res) => {
  try {
    const { status, note } = req.body;
    if (!["approved", "rejected"].includes(status))
      return res
        .status(400)
        .json({ message: "Trạng thái duyệt không hợp lệ." });
    if (status === "rejected" && !String(note || "").trim())
      return res.status(400).json({ message: "Nhập lý do từ chối chi phí." });
    const r = await query(
      "UPDATE issue_costs SET status=?,manager_note=?,reviewed_by=?,reviewed_at=NOW() WHERE id=? AND status='pending'",
      [status, note || "", req.user.id, req.params.id],
    );
    if (!r.affectedRows)
      return res
        .status(404)
        .json({ message: "Không tìm thấy báo cáo chờ duyệt." });
    res.json({
      message:
        status === "approved"
          ? "Đã duyệt chi phí phát sinh."
          : "Đã từ chối báo cáo chi phí.",
    });
  } catch (e) {
    fail(res, e);
  }
});
app.get("/api/announcements", auth, async (req, res) => {
  try {
    let sql =
      "SELECT a.*,u.full_name author,(r.id IS NOT NULL) is_read FROM announcements a JOIN users u ON u.id=a.created_by LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=?";
    let params = [req.user.id];
    if (req.user.role !== "manager") {
      sql += " WHERE a.audience IN ('all',?)";
      params.push(req.user.role === "resident" ? "resident" : "technician");
    }
    sql += " ORDER BY a.id DESC";
    res.json(await query(sql, params));
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/announcements", allow("manager"), async (req, res) => {
  try {
    const { title, content, audience } = req.body;
    if (!title || !content)
      return res
        .status(400)
        .json({ message: "Nhập tiêu đề và nội dung thông báo." });
    if (!["all", "resident", "technician"].includes(audience || "all"))
      return res.status(400).json({ message: "Đối tượng nhận không hợp lệ." });
    await query(
      "INSERT INTO announcements(title,content,audience,created_by) VALUES(?,?,?,?)",
      [title, content, audience || "all", req.user.id],
    );
    res.json({ message: "Đã phát hành thông báo." });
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
        "SELECT e.*,u.full_name creator FROM expenses e JOIN users u ON u.id=e.created_by ORDER BY e.spent_on DESC",
      ),
    );
  } catch (e) {
    fail(res, e);
  }
});
app.post("/api/expenses", allow("manager"), async (req, res) => {
  try {
    const { category, description, amount, spent_on } = req.body;
    if (!category || !description || Number(amount) <= 0 || !spent_on)
      return res.status(400).json({ message: "Kiểm tra thông tin khoản chi." });
    await query(
      "INSERT INTO expenses(category,description,amount,spent_on,created_by) VALUES(?,?,?,?,?)",
      [category, description, amount, spent_on, req.user.id],
    );
    res.json({ message: "Đã lưu khoản chi." });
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
    const { name, category, description, location } = req.body;
    if (!name) return res.status(400).json({ message: "Nhập tên tiện ích." });
    await query(
      "INSERT INTO amenities(name,category,description,location) VALUES(?,?,?,?)",
      [name, category || "", description || "", location || ""],
    );
    res.json({ message: "Đã thêm tiện ích." });
  } catch (e) {
    fail(res, e);
  }
});
app.put("/api/amenities/:id", allow("manager"), async (req, res) => {
  try {
    const { name, category, description, location, status } = req.body;
    if (!name) return res.status(400).json({ message: "Nhập tên tiện ích." });
    const r = await query(
      "UPDATE amenities SET name=?,category=?,description=?,location=?,status=? WHERE id=?",
      [
        name,
        category || "",
        description || "",
        location || "",
        status === "unavailable" ? "unavailable" : "available",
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
      "SELECT COALESCE(SUM(amount),0) total FROM payments WHERE status='success'",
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
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  res.status(status).json({ message: err.message || "Dữ liệu không hợp lệ." });
});
const port = process.env.PORT || 4000;
app.listen(port, () =>
  console.log(`ResiHub API running at http://localhost:${port}`),
);
