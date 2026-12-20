import React, { useEffect, useState } from "react";
import {
  Home,
  Users,
  Building2,
  Wallet,
  Wrench,
  Bell,
  ChartNoAxesCombined,
  UserRound,
  LogOut,
  Menu,
  X,
  Plus,
  Search,
  RefreshCw,
  CheckCircle2,
  Clock3,
  AlertCircle,
  Package,
  CalendarDays,
  ArrowUpRight,
  ShieldCheck,
  ClipboardList,
  Star,
  Settings,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
} from "recharts";
// Set VITE_API_URL to the deployed API base, e.g. https://your-api.onrender.com/api
const API = (
  import.meta.env.VITE_API_URL || "http://localhost:4000/api"
).replace(/\/$/, "");
// Public backend origin is used only for displaying uploaded images.
const API_ORIGIN = (
  import.meta.env.VITE_API_ORIGIN || API.replace(/\/api$/, "")
).replace(/\/$/, "");
const printInvoice = (invoice) => {
  const esc = (v) =>
    String(v ?? "—").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  let details = invoice.details;
  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      details = [{ name: details, amount: invoice.amount }];
    }
  }
  const lines = Array.isArray(details)
    ? details
        .map(
          (d) =>
            `<tr><td>${esc(d.name)}</td><td>${esc(money(d.amount))}</td></tr>`,
        )
        .join("")
    : "";
  const w = window.open("", "_blank", "width=820,height=900");
  if (!w)
    return window.alert(
      "Trình duyệt đang chặn cửa sổ in. Hãy cho phép popup rồi thử lại.",
    );
  w.document.write(
    `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(invoice.invoice_code)}</title><style>body{font:14px Arial,sans-serif;color:#243447;padding:40px;max-width:760px;margin:auto}h1{color:#183B5B;font-size:24px}small{color:#64748b}table{width:100%;border-collapse:collapse;margin:24px 0}td,th{padding:12px;border-bottom:1px solid #dbe4ed;text-align:left}.total{font-size:22px;font-weight:bold;color:#286AA8;text-align:right}.foot{margin-top:50px;color:#64748b;font-size:12px}@media print{button{display:none}}</style></head><body><h1>RESIHUB</h1><small>PHIẾU THÔNG BÁO THANH TOÁN</small><hr><h2>${esc(invoice.invoice_code)}</h2><p>Kỳ thanh toán: <b>${esc(invoice.period)}</b></p><p>Căn hộ: <b>${esc(invoice.apartment_code)}</b></p><p>Hạn thanh toán: <b>${esc(dt(invoice.due_date))}</b></p><table><thead><tr><th>Nội dung</th><th>Thành tiền</th></tr></thead><tbody>${lines}</tbody></table><p class="total">Tổng cộng: ${esc(money(invoice.amount))}</p><p>Trạng thái: ${esc(labels[invoice.status] || invoice.status)}</p><div class="foot">Tài liệu được tạo từ hệ thống ResiHub.</div><button onclick="window.print()">In / Lưu PDF</button><script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`,
  );
  w.document.close();
};
const downloadCsv = async (path, filename) => {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${localStorage.rh_token || ""}` },
  });
  if (!response.ok) {
    let message = "Không thể tải tệp.";
    try {
      message = (await response.json()).message || message;
    } catch {}
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
const money = (n) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(Number(n || 0));
const dt = (d) => (d ? new Date(d).toLocaleDateString("vi-VN") : "—");
const labels = {
  pending: "Chờ tiếp nhận",
  accepted: "Đã tiếp nhận",
  processing: "Đang xử lý",
  in_progress: "Đang xử lý",
  completed: "Hoàn thành",
  rejected: "Từ chối",
  cancelled: "Đã hủy",
  rework: "Yêu cầu xử lý lại",
  pending_review: "Chờ nghiệm thu",
  unpaid: "Chưa thanh toán",
  paid: "Đã thanh toán",
  expired: "Hết hạn",
  overdue: "Quá hạn",
  active: "Hoạt động",
  disabled: "Ngừng hoạt động",
  vacant: "Trống",
  occupied: "Đang sử dụng",
  available: "Đang hoạt động",
  maintenance: "Đang bảo trì",
  unavailable: "Tạm ngưng",
};
const menus = {
  manager: [
    ["Tổng quan", "overview", Home],
    ["Quản lý cư dân", "users", Users],
    ["Quản lý căn hộ", "apartments", Building2],
    ["Phí & hóa đơn", "billing", Wallet],
    ["Sự cố & bảo trì", "issues", Wrench],
    ["Nhân sự", "staff", UserRound],
    ["Chi phí phát sinh", "costs", Wallet],
    ["Chỉ số điện/nước", "meter", ChartNoAxesCombined],
    ["Thông báo", "announcements", Bell],
    ["Tiện ích & dịch vụ", "amenities", Package],
    ["Thu chi & báo cáo", "reports", ChartNoAxesCombined],
  ],
  resident: [
    ["Tổng quan", "overview", Home],
    ["Căn hộ & hồ sơ", "profile", UserRound],
    ["Phí dịch vụ", "billing", Wallet],
    ["Phản ánh sự cố", "issues", Wrench],
    ["Tiện ích & dịch vụ", "amenities", Package],
    ["Thông báo", "announcements", Bell],
    ["Cài đặt", "settings", Settings],
  ],
  technician: [
    ["Tổng quan", "overview", Home],
    ["Công việc được giao", "issues", ClipboardList],
    ["Ghi chỉ số điện/nước", "meter", ChartNoAxesCombined],
    ["Báo cáo vật tư & chi phí", "costs", Wallet],
    ["Lịch sử công việc", "history", Clock3],
    ["Thông báo", "announcements", Bell],
    ["Cài đặt", "settings", Settings],
  ],
};
export default function App() {
  const [token, T] = useState(localStorage.rh_token || ""),
    [user, U] = useState(JSON.parse(localStorage.rh_user || "null")),
    [page, P] = useState("overview"),
    [mobile, M] = useState(false),
    [toast, Q] = useState("");
  const [checkingSession, CS] = useState(Boolean(localStorage.rh_token));
  const api = async (path, opt = {}) => {
    let h = { ...(opt.headers || {}) };
    if (token) h.Authorization = "Bearer " + token;
    if (!(opt.body instanceof FormData)) h["Content-Type"] = "application/json";
    let r = await fetch(API + path, { ...opt, headers: h }),
      d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.message || "Có lỗi xảy ra");
    return d;
  };
  const note = (s) => {
    Q(s);
    setTimeout(() => Q(""), 3500);
  };
  const login = async (identity, password) => {
    let d = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({ identity, password }),
    });
    localStorage.rh_token = d.token;
    localStorage.rh_user = JSON.stringify(d.user);
    T(d.token);
    U(d.user);
  };
  const logout = () => {
    localStorage.removeItem("rh_token");
    localStorage.removeItem("rh_user");
    T("");
    U(null);
    P("overview");
  };
  useEffect(() => {
    if (!token) {
      CS(false);
      return;
    }
    api("/auth/me")
      .then((d) => U(d.user))
      .catch(() => logout())
      .finally(() => CS(false));
  }, []);
  if (checkingSession)
    return (
      <div className="session-loading">Đang kiểm tra phiên đăng nhập…</div>
    );
  if (!token || !user)
    return <Auth api={api} login={login} note={note} toast={toast} />;
  return (
    <div className="shell">
      <aside className={"sidebar " + (mobile ? "open" : "")}>
        <div className="brand">
          <span className="brand-icon">R</span>
          <div>
            <b>ResiHub</b>
            <small>Quản lý khu dân cư</small>
          </div>
          <button className="close" onClick={() => M(false)}>
            <X />
          </button>
        </div>
        <p className="nav-caption">MENU CHÍNH</p>
        {menus[user.role].map(([t, k, I]) => (
          <button
            key={k}
            className={"nav " + (page === k ? "chosen" : "")}
            onClick={() => {
              P(k);
              M(false);
            }}
          >
            <I size={18} />
            {t}
          </button>
        ))}
        <div className="side-bottom">
          <div className="security">
            <ShieldCheck />
            <b>ResiHub an toàn</b>
            <small>Dữ liệu được phân quyền theo vai trò.</small>
          </div>
          <button className="nav" onClick={logout}>
            <LogOut size={18} />
            Đăng xuất
          </button>
        </div>
      </aside>
      {mobile && <div className="shade" onClick={() => M(false)} />}
      <main>
        <header className="top">
          <button className="hamb" onClick={() => M(true)}>
            <Menu />
          </button>
          <span>
            ResiHub <i>/</i> {menus[user.role].find((x) => x[1] === page)?.[0]}
          </span>
          <div className="who">
            <span>{new Date().toLocaleDateString("vi-VN")}</span>
            <div className="avatar">{user.full_name[0]}</div>
            <div>
              <b>{user.full_name}</b>
              <small>
                {user.role === "manager"
                  ? "Ban quản lý"
                  : user.role === "technician"
                    ? "Nhân viên kỹ thuật"
                    : "Cư dân"}
              </small>
            </div>
          </div>
        </header>
        <Content page={page} user={user} api={api} note={note} go={P} />
      </main>
      {toast && (
        <div className="toast">
          <CheckCircle2 />
          {toast}
        </div>
      )}
    </div>
  );
}
function BuildingsArt() {
  return (
    <svg
      className="buildings-art"
      viewBox="0 0 420 250"
      role="img"
      aria-label="Minh họa các tòa nhà khu dân cư"
    >
      <ellipse
        cx="210"
        cy="224"
        rx="190"
        ry="17"
        fill="#b9d7ed"
        opacity=".55"
      />
      <path d="M20 214h380" stroke="#9bbbd4" strokeWidth="2" />
      <g transform="translate(28 58)">
        <path
          d="M0 42 62 8l62 34v112H0z"
          fill="#fff"
          stroke="#315f88"
          strokeWidth="3"
        />
        <path d="M0 42 62 8v146H0z" fill="#dcecf8" />
        <path d="M62 8v146h62V42z" fill="#f7fbff" />
        <path
          d="M-5 42 62 4l67 38"
          fill="none"
          stroke="#315f88"
          strokeWidth="5"
        />
        <g fill="#5c9dca">
          <path d="M14 56h17v20H14zM43 56h17v20H43zM76 56h17v20H76zM103 56h12v20h-12zM14 91h17v20H14zM43 91h17v20H43zM76 91h17v20H76zM103 91h12v20h-12z" />
        </g>
        <path d="M48 119h27v35H48z" fill="#286aa8" />
      </g>
      <g transform="translate(151 16)">
        <path
          d="M0 46 65 8l66 38v178H0z"
          fill="#fff"
          stroke="#315f88"
          strokeWidth="3"
        />
        <path d="M0 46 65 8v216H0z" fill="#e4f1fa" />
        <path d="M65 8v216h66V46z" fill="#f9fcff" />
        <path
          d="M-5 46 65 4l71 42"
          fill="none"
          stroke="#315f88"
          strokeWidth="5"
        />
        <g fill="#5c9dca">
          <path d="M15 61h18v22H15zM45 61h18v22H45zM78 61h18v22H78zM108 61h14v22h-14zM15 99h18v22H15zM45 99h18v22H45zM78 99h18v22H78zM108 99h14v22h-14zM15 137h18v22H15zM45 137h18v22H45zM78 137h18v22H78zM108 137h14v22h-14z" />
        </g>
        <path d="M51 177h29v47H51z" fill="#286aa8" />
      </g>
      <g transform="translate(292 70)">
        <path
          d="M0 34 48 7l49 27v122H0z"
          fill="#fff"
          stroke="#315f88"
          strokeWidth="3"
        />
        <path d="M0 34 48 7v149H0z" fill="#dcecf8" />
        <path d="M48 7v149h49V34z" fill="#f7fbff" />
        <path
          d="M-5 34 48 3l54 31"
          fill="none"
          stroke="#315f88"
          strokeWidth="5"
        />
        <g fill="#5c9dca">
          <path d="M12 48h14v18H12zM36 48h14v18H36zM62 48h14v18H62zM12 81h14v18H12zM36 81h14v18H36zM62 81h14v18H62zM12 114h14v18H12zM36 114h14v18H36zM62 114h14v18H62z" />
        </g>
      </g>
      <g fill="#70a98b">
        <circle cx="24" cy="203" r="12" />
        <path d="M24 203v20" stroke="#547c69" strokeWidth="4" />
        <circle cx="385" cy="205" r="13" />
        <path d="M385 205v18" stroke="#547c69" strokeWidth="4" />
      </g>
    </svg>
  );
}

function Auth({ api, login, note, toast }) {
  const [mode, S] = useState("welcome"),
    [id, I] = useState(""),
    [pw, W] = useState(""),
    [f, F] = useState({});
  const [busy, B] = useState(false);
  const [otpCode, OC] = useState(""),
    [otpTicket, OT] = useState(""),
    [otpDemo, OD] = useState(""),
    [otpSent, OS] = useState(false);
  const contact = String(f.email || f.phone || "").trim();
  const requestOtp = async () => {
    if (!contact)
      return note("Nhập email hoặc số điện thoại trước khi lấy OTP.");
    B(true);
    try {
      const d = await api("/auth/otp/request", {
        method: "POST",
        body: JSON.stringify({ destination: contact }),
      });
      OD(d.demo_code || "");
      OS(true);
      OT("");
      note(d.message);
    } catch (e) {
      note(e.message);
    } finally {
      B(false);
    }
  };
  const verifyOtp = async () => {
    B(true);
    try {
      const d = await api("/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ destination: contact, code: otpCode }),
      });
      OT(d.otp_ticket);
      note(d.message);
    } catch (e) {
      note(e.message);
    } finally {
      B(false);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    B(true);
    try {
      if (mode === "login") await login(id, pw);
      else {
        if (!String(f.email || "").trim() && !String(f.phone || "").trim())
          throw Error("Vui lòng nhập email hoặc số điện thoại.");
        if (!otpTicket) throw Error("Vui lòng xác thực OTP trước khi đăng ký.");
        let d = await api("/auth/register", {
          method: "POST",
          body: JSON.stringify({ ...f, otp_ticket: otpTicket }),
        });
        note(d.message);
        S("login");
      }
    } catch (e) {
      note(e.message);
    } finally {
      B(false);
    }
  };
  return (
    <div
      className={`auth ${mode === "welcome" ? "auth-welcome" : mode === "login" ? "auth-login" : "auth-register"}`}
    >
      <div className="auth-left">
        <div className="brand">
          <span className="brand-icon">R</span>
          <b>ResiHub</b>
        </div>
        <div className="hero-copy">
          <small>NỀN TẢNG QUẢN LÝ CƯ DÂN THÔNG MINH</small>
          <h1>
            Kết nối cộng đồng.
            <br />
            Vận hành an tâm.
          </h1>
          <p>
            Mọi thông tin căn hộ, phí dịch vụ và phản ánh sự cố trong cùng một
            nền tảng.
          </p>
          <BuildingsArt />
        </div>
        <div className="skyline">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className="auth-right">
        {mode === "welcome" && (
          <section className="welcome-hero">
            <div>
              <small>NỀN TẢNG QUẢN LÝ CƯ DÂN THÔNG MINH</small>
              <h1>
                Chào mừng bạn đến với
                <br />
                <strong>HỆ THỐNG RESIHUB</strong>
              </h1>
              <p>
                Nền tảng kết nối cư dân, ban quản lý và nhân viên.
                <br />
                Cùng xây dựng môi trường sống hiện đại, tiện nghi.
              </p>
              <div className="hero-tags">
                <span>01 · Cư dân & căn hộ</span>
                <span>02 · Phí dịch vụ</span>
                <span>03 · Sự cố & bảo trì</span>
              </div>
            </div>
            <BuildingsArt />
          </section>
        )}
        <form onSubmit={submit}>
          {mode !== "welcome" && (
            <>
              <small className="eyebrow">XIN CHÀO BẠN</small>
              <h2>
                {mode === "login"
                  ? "Đăng nhập ResiHub"
                  : "Tạo tài khoản cư dân"}
              </h2>
              <p className="muted">
                {mode === "login"
                  ? "Đăng nhập bằng email hoặc số điện thoại đã đăng ký."
                  : "Tạo tài khoản để kết nối với khu dân cư. Tài khoản mới cần Ban quản lý phê duyệt."}
              </p>
            </>
          )}
          {mode === "welcome" ? (
            <>
              <div className="role-section-title">
                <h2>Bạn sẽ truy cập với vai trò nào?</h2>
                <p>
                  Chọn vai trò phù hợp để tiếp tục sử dụng hệ thống ResiHub.
                </p>
              </div>
              <div className="role-cards">
                {[
                  [
                    "01",
                    "Cư dân",
                    "Tra cứu phí, gửi phản ánh và nhận thông báo.",
                  ],
                  [
                    "02",
                    "Ban quản lý",
                    "Quản lý cư dân, căn hộ và vận hành khu dân cư.",
                  ],
                  [
                    "03",
                    "Nhân viên kỹ thuật",
                    "Tiếp nhận và cập nhật tiến độ công việc.",
                  ],
                ].map(([n, title, desc]) => (
                  <button
                    type="button"
                    className="role-card"
                    key={n}
                    onClick={() => S("login")}
                  >
                    <small>{n} / RESIHUB</small>
                    <b>{title}</b>
                    <span>{desc}</span>
                    <strong>Tiếp tục →</strong>
                  </button>
                ))}
                <button
                  type="button"
                  className="primary block"
                  onClick={() => S("login")}
                >
                  Đăng nhập hệ thống
                </button>
                <button
                  type="button"
                  className="outline block"
                  onClick={() => S("register")}
                >
                  Đăng ký tài khoản cư dân
                </button>
              </div>
            </>
          ) : mode === "login" ? (
            <>
              <label>Email hoặc số điện thoại</label>
              <input required value={id} onChange={(e) => I(e.target.value)} />
              <label>Mật khẩu</label>
              <input
                type="password"
                required
                value={pw}
                onChange={(e) => W(e.target.value)}
              />
            </>
          ) : (
            <>
              {[
                ["full_name", "Họ và tên"],
                ["email", "Email"],
                ["phone", "Số điện thoại"],
                ["apartment_code", "Mã căn hộ"],
                ["password", "Mật khẩu (tối thiểu 8 ký tự)"],
              ].map(([k, t]) => (
                <React.Fragment key={k}>
                  <label>
                    {t}
                    {["email", "phone", "apartment_code"].includes(k)
                      ? " (không bắt buộc)"
                      : ""}
                  </label>
                  <input
                    required={!["email", "phone", "apartment_code"].includes(k)}
                    onChange={(e) => {
                      F({ ...f, [k]: e.target.value });
                      if (k === "email" || k === "phone") {
                        OT("");
                        OS(false);
                        OD("");
                        OC("");
                      }
                    }}
                    minLength={k === "password" ? 8 : undefined}
                    type={
                      k === "password"
                        ? "password"
                        : k === "email"
                          ? "email"
                          : "text"
                    }
                    value={f[k] || ""}
                  />
                </React.Fragment>
              ))}
              <button
                type="button"
                className="outline block"
                disabled={busy || !contact}
                onClick={requestOtp}
              >
                {otpSent ? "Gửi lại mã OTP" : "Nhận mã OTP mô phỏng"}
              </button>
              {otpSent && (
                <div className="otp-demo">
                  <small>
                    Mã OTP dùng trong bản mô phỏng: <b>{otpDemo}</b> (hết hạn
                    sau 5 phút)
                  </small>
                  <label>Nhập mã OTP</label>
                  <input
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) =>
                      OC(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="6 chữ số"
                  />
                  <button
                    type="button"
                    className="outline block"
                    disabled={busy || otpCode.length !== 6}
                    onClick={verifyOtp}
                  >
                    Xác thực OTP
                  </button>
                  {otpTicket && (
                    <small className="success-text">
                      Đã xác thực thông tin liên hệ.
                    </small>
                  )}
                </div>
              )}
            </>
          )}
          {mode !== "welcome" && (
            <button
              className="primary block"
              disabled={busy || (mode === "register" && !otpTicket)}
            >
              {busy
                ? "Đang xử lý..."
                : mode === "login"
                  ? "Đăng nhập"
                  : "Tạo tài khoản"}
            </button>
          )}
          {mode === "login" && (
            <div className="demo">
              <b>Tài khoản demo</b>
              <span>admin@resihub.vn / Admin@123</span>
              <span>kythuat@resihub.vn / Tech@123</span>
              <span>cudan@resihub.vn / Resident@123</span>
            </div>
          )}
          {mode !== "welcome" && (
            <p className="switch">
              {mode === "login" ? "Chưa có tài khoản?" : "Đã có tài khoản?"}{" "}
              <button
                type="button"
                onClick={() =>
                  S(
                    mode === "login"
                      ? "register"
                      : mode === "register"
                        ? "login"
                        : "welcome",
                  )
                }
              >
                {mode === "login"
                  ? "Đăng ký ngay"
                  : mode === "register"
                    ? "Đăng nhập"
                    : ""}
              </button>
            </p>
          )}
          {mode !== "welcome" && (
            <button
              type="button"
              className="back-home"
              onClick={() => S("welcome")}
            >
              ← Quay lại trang mở đầu
            </button>
          )}
        </form>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
function Content({ page, user, api, note, go }) {
  const [data, D] = useState([]),
    [summary, G] = useState(null),
    [search, S] = useState(""),
    [status, V] = useState("all"),
    [modal, Q] = useState(""),
    [refresh, R] = useState(0),
    [tab, T] = useState("invoices"),
    [selected, Z] = useState(null),
    [form, F] = useState({});
  const load = async () => {
    try {
      const path = {
        overview: "/summary",
        profile: "/summary",
        settings: "/auth/me",
        reports: "/reports",
        users: "/users?group=resident",
        apartments: "/apartments",
        billing: "/invoices",
        issues: "/issues",
        staff: "/users?group=staff",
        announcements: "/announcements",
        amenities: "/amenities",
        meter: "/meter-readings",
        costs: "/issue-costs",
        history: "/issues",
      }[page];
      let d = await api(path);
      if (["overview", "profile", "settings", "reports"].includes(page)) G(d);
      else D(Array.isArray(d) ? d : []);
    } catch (e) {
      note(e.message);
    }
  };
  useEffect(() => {
    load();
  }, [page, refresh]);
  const act = async (path, method = "POST", body = {}) => {
    try {
      let d = await api(path, {
        method,
        body: body instanceof FormData ? body : JSON.stringify(body),
      });
      note(d.message || "Đã lưu.");
      Q("");
      Z(null);
      R((x) => x + 1);
    } catch (e) {
      note(e.message);
    }
  };
  const rows = data.filter(
    (x) =>
      JSON.stringify(x).toLowerCase().includes(search.toLowerCase()) &&
      (status === "all" || x.status === status),
  );
  if (page === "overview")
    return <Overview user={user} data={summary} go={go} />;
  if (page === "profile") return <Profile user={user} data={summary} />;
  if (page === "settings") return <SettingsView api={api} note={note} />;
  if (["meter", "costs", "history"].includes(page))
    return (
      <Operations
        page={page}
        user={user}
        rows={rows}
        api={api}
        note={note}
        refresh={() => R((x) => x + 1)}
      />
    );
  if (page === "reports")
    return (
      <Reports
        data={summary}
        api={api}
        note={note}
        refresh={() => R((x) => x + 1)}
      />
    );
  const title = {
    users: "Quản lý cư dân",
    apartments: "Quản lý căn hộ",
    billing: "Phí dịch vụ & hóa đơn",
    issues:
      user.role === "resident"
        ? "Phản ánh sự cố của tôi"
        : user.role === "technician"
          ? "Công việc được giao"
          : "Quản lý sự cố & bảo trì",
    staff: "Quản lý nhân sự",
    announcements: "Thông báo",
    amenities: "Tiện ích & dịch vụ",
    meter: "Ghi nhận chỉ số điện / nước",
    costs: "Báo cáo vật tư & chi phí phát sinh",
    history: "Lịch sử công việc",
  }[page];
  const add =
    (user.role === "manager" &&
      [
        "users",
        "staff",
        "apartments",
        "billing",
        "announcements",
        "amenities",
      ].includes(page)) ||
    (user.role === "resident" && page === "issues");
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <small className="eyebrow">RESIHUB / QUẢN LÝ</small>
          <h1>{title}</h1>
          <p>Quản lý tập trung và theo dõi thông tin khu dân cư.</p>
        </div>
        <div className="actions">
          <button className="outline" onClick={() => R((x) => x + 1)}>
            <RefreshCw size={16} /> Làm mới
          </button>
          {add && (
            <button
              className="primary"
              onClick={() => {
                F({
                  role: "resident",
                  building: "Tòa A",
                  status: "vacant",
                  audience: "all",
                  priority: "medium",
                  billing_mode: "automatic",
                });
                Q(page === "billing" && tab === "fees" ? "fees" : page);
              }}
            >
              <Plus size={17} />
              {page === "issues"
                ? "Gửi phản ánh"
                : page === "billing"
                  ? tab === "fees"
                    ? "Thêm khoản phí"
                    : "Tạo hóa đơn"
                  : "Thêm mới"}
            </button>
          )}
        </div>
      </div>
      {page === "billing" ? (
        <Billing
          data={rows}
          user={user}
          api={api}
          note={note}
          refresh={() => R((x) => x + 1)}
          tab={tab}
          setTab={T}
        />
      ) : page === "issues" ? (
        <IssueList
          data={rows}
          user={user}
          api={api}
          act={act}
          selected={selected}
          setSelected={Z}
        />
      ) : (
        <>
          <div className="toolbar">
            <div className="search">
              <Search size={17} />
              <input
                placeholder="Tìm kiếm..."
                value={search}
                onChange={(e) => S(e.target.value)}
              />
            </div>
            <select value={status} onChange={(e) => V(e.target.value)}>
              <option value="all">Tất cả trạng thái</option>
              {(page === "issues"
                ? ["pending", "processing", "completed", "rejected"]
                : page === "amenities"
                  ? ["available", "maintenance", "unavailable"]
                  : page === "apartments"
                    ? ["occupied", "vacant", "maintenance"]
                    : ["pending", "active", "rejected", "disabled"]
              ).map((x) => (
                <option key={x} value={x}>
                  {labels[x] || x}
                </option>
              ))}
            </select>
          </div>
          <Table
            page={page}
            rows={rows}
            user={user}
            act={act}
            onEdit={(item) => {
              F({ ...item });
              Q("amenities");
            }}
          />
        </>
      )}
      {modal && (
        <FormModal
          page={modal}
          form={form}
          set={F}
          close={() => Q("")}
          act={act}
          api={api}
        />
      )}
    </div>
  );
}
function Operations({ page, user, rows, api, note, refresh }) {
  const [form, setForm] = useState({
    utility_type: "electricity",
    period: "",
    start_reading: "",
    end_reading: "",
    issue_id: "",
    reason: "",
    other_cost: "",
    apartment_id: "",
  });
  const [apartments, setApartments] = useState([]);
  const [apartmentSearch, setApartmentSearch] = useState("");
  const [reviewNote, setReviewNote] = useState({});
  useEffect(() => {
    if (page === "meter")
      api("/apartments")
        .then(setApartments)
        .catch((e) => note(e.message));
  }, [page]);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (page === "meter") {
        if (!form.apartment_id)
          throw new Error("Hãy chọn mã căn hộ từ danh sách gợi ý.");
        await api("/meter-readings", {
          method: "POST",
          body: JSON.stringify({
            apartment_id: Number(form.apartment_id),
            meter_type: form.utility_type,
            period: String(form.period || "").trim(),
            old_value: Number(form.start_reading),
            new_value: Number(form.end_reading),
            note: form.notes || "",
          }),
        });
      } else
        await api(`/issues/${form.issue_id}/costs`, {
          method: "POST",
          body: JSON.stringify({
            reason: form.reason,
            other_cost: Number(form.other_cost || 0),
            materials: [],
          }),
        });
      note(
        page === "meter"
          ? "Đã lưu chỉ số."
          : "Đã gửi báo cáo chi phí chờ duyệt.",
      );
      setForm({
        utility_type: "electricity",
        period: "",
        start_reading: "",
        end_reading: "",
        issue_id: "",
        reason: "",
        other_cost: "",
        apartment_id: "",
      });
      setApartmentSearch("");
      refresh();
    } catch (e) {
      note(e.message);
    } finally {
      setBusy(false);
    }
  };
  const review = async (id, status) => {
    try {
      const d = await api(`/issue-costs/${id}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status, note: reviewNote[id] || "" }),
      });
      note(d.message);
      refresh();
    } catch (e) {
      note(e.message);
    }
  };
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <small className="eyebrow">RESIHUB / NGHIỆP VỤ</small>
          <h1>
            {page === "meter"
              ? "Ghi nhận chỉ số điện / nước"
              : page === "costs"
                ? "Báo cáo vật tư & chi phí phát sinh"
                : "Lịch sử công việc"}
          </h1>
          <p>Dữ liệu được lưu trên hệ thống và phân quyền theo tài khoản.</p>
        </div>
        <button className="outline" onClick={refresh}>
          <RefreshCw size={16} /> Làm mới
        </button>
      </div>
      {page === "meter" && user.role === "technician" && (
        <form className="panel settings" onSubmit={submit}>
          <h3>Phiếu ghi nhận chỉ số</h3>
          <label>Tìm hoặc chọn mã căn hộ</label>
          <input
            list="meter-apartment-options"
            placeholder="Nhập mã căn hộ, ví dụ A101"
            required
            value={apartmentSearch}
            onChange={(e) => {
              const value = e.target.value;
              setApartmentSearch(value);
              const found = apartments.find(
                (a) =>
                  String(a.code).toLowerCase() === value.trim().toLowerCase(),
              );
              setForm({ ...form, apartment_id: found ? found.id : "" });
            }}
          />
          <datalist id="meter-apartment-options">
            {apartments.map((a) => (
              <option key={a.id} value={a.code}>
                {a.building || ""} · Tầng {a.floor_no}
              </option>
            ))}
          </datalist>
          {form.apartment_id ? (
            <small className="muted">Đã chọn căn hộ {apartmentSearch}.</small>
          ) : (
            <small className="muted">
              Chọn đúng mã căn hộ trong danh sách gợi ý để hệ thống tự nhận
              diện.
            </small>
          )}
          <label>Loại chỉ số</label>
          <select
            value={form.utility_type}
            onChange={(e) => setForm({ ...form, utility_type: e.target.value })}
          >
            <option value="electricity">Điện</option>
            <option value="water">Nước</option>
          </select>
          <label>Kỳ ghi nhận (VD: 12/2026)</label>
          <input
            required
            value={form.period}
            onChange={(e) => setForm({ ...form, period: e.target.value })}
          />
          <div className="columns">
            <div>
              <label>Chỉ số đầu kỳ</label>
              <input
                type="number"
                min="0"
                step="0.001"
                required
                value={form.start_reading}
                onChange={(e) =>
                  setForm({ ...form, start_reading: e.target.value })
                }
              />
            </div>
            <div>
              <label>Chỉ số cuối kỳ</label>
              <input
                type="number"
                min="0"
                step="0.001"
                required
                value={form.end_reading}
                onChange={(e) =>
                  setForm({ ...form, end_reading: e.target.value })
                }
              />
            </div>
          </div>
          <p>
            Sản lượng:{" "}
            <b>
              {Math.max(
                0,
                Number(form.end_reading || 0) - Number(form.start_reading || 0),
              )}
            </b>
          </p>
          <label>Ghi chú</label>
          <textarea
            value={form.notes || ""}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <button className="primary" disabled={busy}>
            Lưu chỉ số
          </button>
        </form>
      )}
      {page === "costs" && user.role === "technician" && (
        <form className="panel settings" onSubmit={submit}>
          <h3>Phiếu báo cáo chi phí</h3>
          <label>ID công việc được phân công</label>
          <input
            type="number"
            min="1"
            required
            value={form.issue_id}
            onChange={(e) => setForm({ ...form, issue_id: e.target.value })}
          />
          <label>Lý do phát sinh</label>
          <textarea
            required
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
          <label>Chi phí phát sinh khác (VNĐ)</label>
          <input
            type="number"
            min="0"
            required
            value={form.other_cost}
            onChange={(e) => setForm({ ...form, other_cost: e.target.value })}
          />
          <button className="primary" disabled={busy}>
            Gửi Ban quản lý duyệt
          </button>
        </form>
      )}
      <section className="panel">
        <h3>
          {page === "meter"
            ? "Lịch sử chỉ số"
            : page === "costs"
              ? "Danh sách báo cáo chi phí"
              : "Công việc đã giao"}
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {(page === "meter"
                  ? [
                      "Căn hộ",
                      "Loại",
                      "Kỳ",
                      "Đầu kỳ",
                      "Cuối kỳ",
                      "Sản lượng",
                      "Ngày ghi",
                    ]
                  : page === "costs"
                    ? [
                        "Mã sự cố",
                        "Căn hộ",
                        "Nhân viên",
                        "Lý do",
                        "Tổng chi phí",
                        "Trạng thái",
                        "Duyệt",
                      ]
                    : ["Mã sự cố", "Loại", "Vị trí", "Trạng thái", "Ngày tạo"]
                ).map((x) => (
                  <th>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr>
                  {page === "meter" ? (
                    <>
                      <td>{x.apartment_code || "—"}</td>
                      <td>
                        {(x.utility_type || x.meter_type) === "electricity"
                          ? "Điện"
                          : "Nước"}
                      </td>
                      <td>{x.period || "—"}</td>
                      <td>{x.start_reading ?? x.old_value ?? "—"}</td>
                      <td>{x.end_reading ?? x.new_value ?? "—"}</td>
                      <td>
                        {x.usage ??
                          Number(x.new_value || x.end_reading || 0) -
                            Number(x.old_value || x.start_reading || 0)}
                      </td>
                      <td>{dt(x.created_at || x.reading_date)}</td>
                    </>
                  ) : page === "costs" ? (
                    <>
                      <td>{x.issue_code}</td>
                      <td>{x.apartment_code}</td>
                      <td>{x.technician_name}</td>
                      <td>{x.reason}</td>
                      <td>{money(x.total_cost)}</td>
                      <td>
                        <Status value={x.status} />
                      </td>
                      <td>
                        {user.role === "manager" && x.status === "pending" ? (
                          <>
                            <textarea
                              placeholder="Ghi chú duyệt/từ chối"
                              value={reviewNote[x.id] || ""}
                              onChange={(e) =>
                                setReviewNote({
                                  ...reviewNote,
                                  [x.id]: e.target.value,
                                })
                              }
                            />
                            <button
                              className="approve"
                              onClick={() => review(x.id, "approved")}
                            >
                              Duyệt
                            </button>
                            <button
                              className="reject"
                              onClick={() => review(x.id, "rejected")}
                            >
                              Từ chối
                            </button>
                          </>
                        ) : (
                          x.manager_note || "—"
                        )}
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{x.issue_code}</td>
                      <td>{x.category}</td>
                      <td>{x.location}</td>
                      <td>
                        <Status value={x.status} />
                      </td>
                      <td>{dt(x.created_at)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">Chưa có dữ liệu.</div>}
        </div>
      </section>
    </div>
  );
}

function Overview({ user, data, go }) {
  let res = user.role === "resident",
    tech = user.role === "technician";
  return (
    <div className="page">
      <div className="welcome">
        <div>
          <small className="eyebrow">THỨC DẬY CÙNG RESIHUB</small>
          <h1>Xin chào, {user.full_name.split(" ").slice(-1)[0]} ✦</h1>
          <p>
            {res
              ? "Đây là thông tin căn hộ và dịch vụ của bạn."
              : tech
                ? "Theo dõi công việc kỹ thuật được phân công."
                : "Đây là tổng quan hoạt động khu dân cư hôm nay."}
          </p>
        </div>
        <span className="date-pill">
          <CalendarDays size={16} />
          {new Date().toLocaleDateString("vi-VN")}
        </span>
      </div>
      {res ? (
        <>
          <div className="stats">
            {[
              [
                Wallet,
                "Phí chưa thanh toán",
                money(data?.invoices?.debt),
                "gold",
                () => go("billing"),
              ],
              [
                Wrench,
                "Phản ánh đang xử lý",
                data?.issues?.open || 0,
                "blue",
                () => go("issues"),
              ],
              [
                Bell,
                "Thông báo mới",
                data?.announcements?.filter((x) => !x.is_read).length || 0,
                "purple",
                () => go("announcements"),
              ],
              [
                Building2,
                "Căn hộ của tôi",
                data?.apartment?.code || "Chưa gán",
                "green",
                () => go("profile"),
              ],
            ].map(([I, t, v, c, fn]) => (
              <Stat Icon={I} title={t} value={v} tone={c} click={fn} />
            ))}
          </div>
          <div className="columns">
            <section className="panel">
              <PanelTitle
                title="Thông tin căn hộ"
                action="Xem hồ sơ"
                click={() => go("profile")}
              />
              <div className="apt">
                <Building2 size={50} />
                <div>
                  <b>{data?.apartment?.code || "Chưa có căn hộ"}</b>
                  <span>
                    {data?.apartment?.building} · Tầng{" "}
                    {data?.apartment?.floor_no}
                  </span>
                  <small>{data?.apartment?.area || "—"} m²</small>
                </div>
              </div>
            </section>
            <section className="panel">
              <PanelTitle
                title="Thông báo mới"
                action="Xem tất cả"
                click={() => go("announcements")}
              />
              {(data?.announcements || []).slice(0, 4).map((a) => (
                <div className="notice">
                  <i className={!a.is_read ? "unread" : ""} />
                  <div>
                    <b>{a.title}</b>
                    <small>{dt(a.created_at)}</small>
                  </div>
                </div>
              ))}
            </section>
          </div>
          <section className="panel">
            <PanelTitle
              title="Phản ánh gần đây"
              action="Xem tất cả"
              click={() => go("issues")}
            />
            {(data?.recentIssues || []).map((x) => (
              <div className="line">
                <b>
                  {x.issue_code} · {x.category}
                </b>
                <Status value={x.status} />
              </div>
            ))}
          </section>
        </>
      ) : (
        <>
          <div className="stats">
            {(tech
              ? [
                  [
                    ClipboardList,
                    "Công việc được giao",
                    data?.issues?.length || 0,
                    "blue",
                  ],
                  [
                    Clock3,
                    "Đang xử lý",
                    data?.issues?.filter((x) => x.status === "in_progress")
                      .length || 0,
                    "gold",
                  ],
                  [
                    CheckCircle2,
                    "Đã hoàn thành",
                    data?.issues?.filter((x) => x.status === "completed")
                      .length || 0,
                    "green",
                  ],
                ]
              : [
                  [Users, "Cư dân hoạt động", data?.residents || 0, "blue"],
                  [Building2, "Tổng căn hộ", data?.apartments || 0, "purple"],
                  [Wallet, "Tổng đã thu", money(data?.paid), "green"],
                  [
                    AlertCircle,
                    "Công nợ chưa thu",
                    money(data?.unpaid),
                    "gold",
                  ],
                ]
            ).map(([I, t, v, c]) => (
              <Stat Icon={I} title={t} value={v} tone={c} />
            ))}
          </div>
          {!tech && (
            <div className="columns">
              <section className="panel">
                <PanelTitle title="Tình hình sự cố" />
                <ResponsiveContainer width="100%" height={230}>
                  <PieChart>
                    <Pie
                      data={(data?.issues || []).map((x) => ({
                        name: labels[x.status] || x.status,
                        value: x.n,
                      }))}
                      dataKey="value"
                      innerRadius={55}
                      outerRadius={85}
                    >
                      {(data?.issues || []).map((x, i) => (
                        <Cell
                          fill={
                            ["#2d74d5", "#e4a13d", "#37a28b", "#8b7bd0"][i % 4]
                          }
                        />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </section>
              <section className="panel">
                <PanelTitle
                  title="Phản ánh mới nhất"
                  action="Quản lý sự cố"
                  click={() => go("issues")}
                />
                {(data?.latestIssues || []).map((x) => (
                  <div className="notice">
                    <div>
                      <b>
                        {x.issue_code} · {x.category}
                      </b>
                      <small>
                        {x.resident} · {labels[x.status]}
                      </small>
                    </div>
                    <Priority value={x.priority} />
                  </div>
                ))}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
function Stat({ Icon, title, value, tone, click }) {
  return (
    <div className={"stat " + tone} onClick={click}>
      <div>
        <span>{title}</span>
        <Icon size={19} />
      </div>
      <strong>{value}</strong>
      <small>Số liệu từ hệ thống</small>
    </div>
  );
}
function PanelTitle({ title, action, click }) {
  return (
    <div className="panel-title">
      <h3>{title}</h3>
      {action && (
        <button onClick={click}>
          {action}
          <ArrowUpRight size={14} />
        </button>
      )}
    </div>
  );
}
function Status({ value }) {
  return <span className={"status s-" + value}>{labels[value] || value}</span>;
}
function Priority({ value }) {
  return (
    <span className={"priority p-" + value}>
      {{ urgent: "Khẩn cấp", high: "Cao", medium: "Trung bình", low: "Thấp" }[
        value
      ] || value}
    </span>
  );
}
function Table({ page, rows, user, act, onEdit }) {
  if (page === "announcements")
    return (
      <div className="cards">
        {rows.map((x) => (
          <article className="panel announcement">
            <small>{dt(x.created_at)}</small>
            <h3>{x.title}</h3>
            <p>{x.content}</p>
            {user.role === "manager" && (
              <button
                className="reject"
                onClick={() => act(`/announcements/${x.id}`, "DELETE")}
              >
                Xóa thông báo
              </button>
            )}
            {!x.is_read && user.role !== "manager" && (
              <button
                className="link"
                onClick={() => act(`/announcements/${x.id}/read`, "PATCH")}
              >
                Đánh dấu đã đọc
              </button>
            )}
          </article>
        ))}
      </div>
    );
  if (page === "amenities")
    return (
      <div className="cards">
        {rows.map((x) => (
          <article className="panel amenity">
            <Package />
            <h3>{x.name}</h3>
            <p>{x.description}</p>
            <small>{x.location || "Chưa cập nhật vị trí"}</small>
            <Status value={x.status || "available"} />
            {user.role === "manager" && (
              <div className="actions">
                <button className="outline" onClick={() => onEdit?.(x)}>
                  Chỉnh sửa
                </button>
                <button
                  className="reject"
                  onClick={() => {
                    if (window.confirm("Bạn có chắc muốn xóa tiện ích này?"))
                      act(`/amenities/${x.id}`, "DELETE");
                  }}
                >
                  Xóa tiện ích
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    );
  const userPage = page === "users" || page === "staff";
  const cols = userPage
    ? ["Họ tên", "Email", "Điện thoại", "Vai trò", "Căn hộ", "Trạng thái"]
    : page === "apartments"
      ? ["Mã căn hộ", "Tòa", "Tầng", "Diện tích", "Cư dân", "Trạng thái"]
      : ["Họ tên", "Email", "Vai trò", "Trạng thái"];
  return (
    <>
      {page === "users" && user.role === "manager" && (
        <div className="export-actions">
          <button
            className="outline"
            onClick={() =>
              downloadCsv("/export/residents", "danh-sach-cu-dan.csv").catch(
                (e) => window.alert(e.message),
              )
            }
          >
            Xuất danh sách cư dân CSV
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {cols.map((x) => (
                <th>{x}</th>
              ))}
              {user.role === "manager" && <th>Thao tác</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr>
                {userPage ? (
                  <>
                    <td>
                      <b>{r.full_name}</b>
                    </td>
                    <td>{r.email}</td>
                    <td>{r.phone || "—"}</td>
                    <td>
                      {r.role === "manager"
                        ? "Ban quản lý"
                        : r.role === "technician"
                          ? "Kỹ thuật"
                          : "Cư dân"}
                    </td>
                    <td>{r.apartment_code || "—"}</td>
                    <td>
                      <Status value={r.status} />
                    </td>
                    {user.role === "manager" && (
                      <td>
                        {r.status === "pending" && (
                          <>
                            <button
                              className="approve"
                              onClick={() =>
                                act(`/users/${r.id}/status`, "PATCH", {
                                  status: "active",
                                })
                              }
                            >
                              Duyệt
                            </button>
                            <button
                              className="reject"
                              onClick={() =>
                                act(`/users/${r.id}/status`, "PATCH", {
                                  status: "rejected",
                                })
                              }
                            >
                              Từ chối
                            </button>
                          </>
                        )}
                        {r.status !== "disabled" && r.role !== "manager" && (
                          <button
                            className="reject"
                            onClick={() => act(`/users/${r.id}`, "DELETE")}
                          >
                            Ngừng
                          </button>
                        )}
                      </td>
                    )}
                  </>
                ) : page === "apartments" ? (
                  <>
                    <td>
                      <b>{r.code}</b>
                    </td>
                    <td>{r.building}</td>
                    <td>{r.floor_no}</td>
                    <td>{r.area} m²</td>
                    <td>{r.residents}</td>
                    <td>
                      <Status value={r.status} />
                    </td>
                    {user.role === "manager" && (
                      <td>
                        <button
                          className="reject"
                          onClick={() => act(`/apartments/${r.id}`, "DELETE")}
                        >
                          Xóa
                        </button>
                      </td>
                    )}
                  </>
                ) : (
                  <>
                    <td>{r.full_name}</td>
                    <td>{r.email}</td>
                    <td>{r.role}</td>
                    <td>
                      <Status value={r.status} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">Chưa có dữ liệu phù hợp.</div>}
      </div>
    </>
  );
}
function Billing({ data, user, api, note, refresh, tab, setTab }) {
  const [pays, S] = useState([]),
    [fees, F] = useState([]),
    [pay, P] = useState(null),
    [method, M] = useState("Chuyển khoản QR");
  useEffect(() => {
    api("/payments")
      .then(S)
      .catch(() => {});
    if (user.role === "manager")
      api("/fees")
        .then(F)
        .catch(() => {});
  }, [tab, data, user.role]);
  const payNow = async () => {
    try {
      let d = await api(`/invoices/${pay.id}/pay`, {
        method: "POST",
        body: JSON.stringify({ method }),
      });
      note(d.message + " " + d.transaction_code);
      P(null);
      refresh();
    } catch (e) {
      note(e.message);
    }
  };
  return (
    <>
      <div className="page-actions export-actions">
        <button
          className="outline"
          onClick={() =>
            downloadCsv("/export/invoices", "danh-sach-hoa-don.csv").catch(
              (e) => note(e.message),
            )
          }
        >
          Xuất hóa đơn CSV
        </button>
        <button
          className="outline"
          onClick={() =>
            downloadCsv("/export/payments", "lich-su-thanh-toan.csv").catch(
              (e) => note(e.message),
            )
          }
        >
          Xuất lịch sử thanh toán CSV
        </button>
      </div>
      <div className="tabs">
        <button
          className={tab === "invoices" ? "active" : ""}
          onClick={() => setTab("invoices")}
        >
          Hóa đơn
        </button>
        <button
          className={tab === "payments" ? "active" : ""}
          onClick={() => setTab("payments")}
        >
          Lịch sử thanh toán
        </button>
        {user.role === "manager" && (
          <button
            className={tab === "fees" ? "active" : ""}
            onClick={() => setTab("fees")}
          >
            Danh mục phí
          </button>
        )}
      </div>
      {tab === "invoices" ? (
        <div className="cards">
          {data.map((i) => (
            <article className="panel invoice">
              <div className="invoice-top">
                <small>{i.invoice_code}</small>
                <Status value={i.status} />
              </div>
              <h3>{i.period}</h3>
              <p>
                Căn hộ: <b>{i.apartment_code}</b>
              </p>
              {Array.isArray(i.details)
                ? i.details.map((d) => (
                    <div className="line">
                      <span>{d.name}</span>
                      <b>{money(d.amount)}</b>
                    </div>
                  ))
                : typeof i.details === "string"
                  ? (() => {
                      try {
                        return JSON.parse(i.details).map((d) => (
                          <div className="line">
                            <span>{d.name}</span>
                            <b>{money(d.amount)}</b>
                          </div>
                        ));
                      } catch {
                        return null;
                      }
                    })()
                  : null}
              <p>Hạn thanh toán: {dt(i.due_date)}</p>
              <small>Tổng thanh toán</small>
              <strong>{money(i.amount)}</strong>
              <button
                className="outline"
                type="button"
                onClick={() => printInvoice(i)}
              >
                In hóa đơn / Lưu PDF
              </button>
              {user.role === "resident" && i.status === "unpaid" && (
                <button className="primary block" onClick={() => P(i)}>
                  Thanh toán hóa đơn
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {(tab === "payments"
                    ? [
                        "Mã hóa đơn",
                        "Căn hộ",
                        "Số tiền",
                        "Phương thức",
                        "Mã giao dịch",
                        "Ngày thanh toán",
                      ]
                    : ["Khoản phí", "Đơn giá", "Đơn vị", "Trạng thái"]
                  ).map((x) => (
                    <th>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(tab === "payments" ? pays : fees).map((x) => (
                  <tr>
                    {tab === "payments" ? (
                      <>
                        <td>{x.invoice_code}</td>
                        <td>{x.apartment_code}</td>
                        <td>{money(x.amount)}</td>
                        <td>{x.method}</td>
                        <td>{x.transaction_code}</td>
                        <td>{dt(x.paid_at)}</td>
                      </>
                    ) : (
                      <>
                        <td>{x.name}</td>
                        <td>{money(x.unit_price)}</td>
                        <td>{x.unit}</td>
                        <td>
                          <Status value={x.active ? "active" : "disabled"} />
                          {x.active ? (
                            <button
                              className="reject"
                              onClick={() =>
                                api(`/fees/${x.id}`, { method: "DELETE" })
                                  .then((d) => {
                                    note(d.message);
                                    api("/fees").then(F);
                                  })
                                  .catch((e) => note(e.message))
                              }
                            >
                              Ngừng áp dụng
                            </button>
                          ) : null}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {pay && (
        <div className="modal-bg">
          <div className="modal">
            <button className="x" onClick={() => P(null)}>
              <X />
            </button>
            <small className="eyebrow">THANH TOÁN HÓA ĐƠN</small>
            <h2>{pay.invoice_code}</h2>
            <strong className="amount">{money(pay.amount)}</strong>
            <label>Phương thức thanh toán</label>
            <select value={method} onChange={(e) => M(e.target.value)}>
              <option>Chuyển khoản QR</option>
              <option>Ví MoMo (mô phỏng)</option>
              <option>VNPay (mô phỏng)</option>
            </select>
            <div className="qr">
              ▦
              <small>Mã QR minh họa — không xác nhận giao dịch ngân hàng</small>
            </div>
            <button className="primary block" onClick={payNow}>
              Xác nhận thanh toán
            </button>
            <small className="muted">
              Giao dịch mô phỏng phục vụ trình diễn đồ án.
            </small>
          </div>
        </div>
      )}
    </>
  );
}
function IssueList({ data, user, api, act, selected, setSelected }) {
  const [techs, T] = useState([]),
    [assign, A] = useState({}),
    [result, R] = useState(""),
    [rating, G] = useState(5),
    [afterImage, AI] = useState(null),
    [history, H] = useState([]),
    [rejectReason, RR] = useState("");
  useEffect(() => {
    if (user.role === "manager")
      api("/technicians")
        .then(T)
        .catch(() => {});
  }, []);
  const update = (id, status, body = {}) => {
    if (status === "pending_review") {
      if (!afterImage) return window.alert("Vui lòng chọn ảnh sau khi xử lý.");
      const fd = new FormData();
      fd.append("status", status);
      Object.entries(body).forEach(([k, v]) => fd.append(k, v ?? ""));
      fd.append("after_image", afterImage);
      return act(`/issues/${id}/status`, "PATCH", fd);
    }
    return act(`/issues/${id}/status`, "PATCH", { status, ...body });
  };
  const openIssue = async (issue) => {
    setSelected(issue);
    R("");
    RR("");
    try {
      H(await api(`/issue-logs/${issue.id}`));
    } catch {
      H([]);
    }
  };
  return (
    <>
      <div className="issue-list">
        {data.map((i) => (
          <article className="panel issue">
            <div className="invoice-top">
              <small>{i.issue_code}</small>
              <Status value={i.status} />
            </div>
            <h3>
              {i.category} · {i.location}
            </h3>
            <p>{i.description}</p>
            <div className="issue-meta">
              <span>
                {i.apartment_code || "Căn hộ"} · {i.resident_name || "Bạn"}
              </span>
              <Priority value={i.priority} />
              <small>{dt(i.created_at)}</small>
            </div>
            {i.image_path && (
              <a
                href={API_ORIGIN + i.image_path}
                target="_blank"
                rel="noreferrer"
              >
                Xem ảnh đính kèm
              </a>
            )}
            <button className="outline" onClick={() => openIssue(i)}>
              Chi tiết & xử lý
            </button>
            {user.role === "resident" && i.status === "pending" && (
              <button
                className="reject"
                onClick={() => act(`/issues/${i.id}/cancel`, "PATCH")}
              >
                Hủy phản ánh
              </button>
            )}
          </article>
        ))}
      </div>
      {selected && (
        <div className="modal-bg">
          <div className="modal wide">
            <button className="x" onClick={() => setSelected(null)}>
              <X />
            </button>
            <small className="eyebrow">{selected.issue_code}</small>
            <h2>{selected.category}</h2>
            <p>{selected.description}</p>
            {selected.image_path && (
              <p>
                <a
                  href={API_ORIGIN + selected.image_path}
                  target="_blank"
                  rel="noreferrer"
                >
                  Xem ảnh hiện trạng
                </a>
              </p>
            )}
            {selected.result && (
              <section className="panel">
                <b>Kết quả xử lý</b>
                <p>{selected.result}</p>
                {selected.after_image && (
                  <a
                    href={API_ORIGIN + selected.after_image}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Xem ảnh nghiệm thu
                  </a>
                )}
              </section>
            )}
            {selected.reject_reason && (
              <p className="error-text">
                Lý do từ chối: {selected.reject_reason}
              </p>
            )}
            <section className="panel">
              <b>Lịch sử xử lý</b>
              {history.length ? (
                history.map((h) => (
                  <div className="line">
                    <span>
                      {h.action} · {h.actor_name}
                    </span>
                    <small>
                      {dt(h.created_at)} {h.note ? `— ${h.note}` : ""}
                    </small>
                  </div>
                ))
              ) : (
                <small>Chưa có cập nhật.</small>
              )}
            </section>
            <p>
              <b>Vị trí:</b> {selected.location} ·{" "}
              <Status value={selected.status} />
            </p>
            {user.role === "manager" && (
              <>
                <label>Nhân viên kỹ thuật</label>
                <select
                  onChange={(e) =>
                    A({ ...assign, technician_id: e.target.value })
                  }
                >
                  <option value="">Chọn nhân viên</option>
                  {techs.map((t) => (
                    <option value={t.id}>{t.full_name}</option>
                  ))}
                </select>
                <label>Hạn xử lý</label>
                <input
                  type="date"
                  onChange={(e) =>
                    A({ ...assign, expected_date: e.target.value })
                  }
                />
                <label>Ưu tiên</label>
                <select
                  onChange={(e) => A({ ...assign, priority: e.target.value })}
                >
                  <option value="medium">Trung bình</option>
                  <option value="high">Cao</option>
                  <option value="high">Cao</option>
                  <option value="low">Thấp</option>
                </select>
                <button
                  className="primary block"
                  onClick={() => update(selected.id, "accepted", assign)}
                >
                  Tiếp nhận & phân công
                </button>
                <label>Lý do từ chối (nếu không hợp lệ)</label>
                <textarea
                  value={rejectReason}
                  onChange={(e) => RR(e.target.value)}
                  placeholder="Nêu rõ lý do từ chối"
                />
                <button
                  className="reject"
                  onClick={() =>
                    update(selected.id, "rejected", { note: rejectReason })
                  }
                >
                  Từ chối phản ánh
                </button>
              </>
            )}
            {user.role === "manager" &&
              selected.status === "pending_review" && (
                <>
                  <p>
                    Nhân viên đã gửi kết quả. Ban quản lý kiểm tra trước khi xác
                    nhận hoàn tất.
                  </p>
                  <button
                    className="primary block"
                    onClick={() =>
                      update(selected.id, "completed", {
                        note: "Ban quản lý đã nghiệm thu đạt yêu cầu.",
                      })
                    }
                  >
                    Nghiệm thu đạt
                  </button>
                  <label>Lý do yêu cầu xử lý lại</label>
                  <textarea
                    value={rejectReason}
                    onChange={(e) => RR(e.target.value)}
                  />
                  <button
                    className="reject"
                    onClick={() =>
                      update(selected.id, "rework", { note: rejectReason })
                    }
                  >
                    Yêu cầu xử lý lại
                  </button>
                </>
              )}
            {user.role === "technician" && (
              <>
                <label>Kết quả xử lý</label>
                <textarea value={result} onChange={(e) => R(e.target.value)} />
                <label>Ảnh sau khi xử lý (bắt buộc)</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => AI(e.target.files?.[0] || null)}
                />
                <button
                  className="outline block"
                  onClick={() =>
                    update(selected.id, "in_progress", { note: "Đã nhận việc" })
                  }
                >
                  Xác nhận nhận việc
                </button>
                <button
                  className="primary block"
                  onClick={() =>
                    update(selected.id, "pending_review", {
                      result,
                      note: result,
                    })
                  }
                >
                  Gửi nghiệm thu
                </button>
              </>
            )}
            {user.role === "resident" && selected.status === "completed" && (
              <>
                <label>Đánh giá (1–5 sao)</label>
                <select value={rating} onChange={(e) => G(+e.target.value)}>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option value={n}>{n} sao</option>
                  ))}
                </select>
                <label>Góp ý</label>
                <textarea value={result} onChange={(e) => R(e.target.value)} />
                <button
                  className="primary block"
                  onClick={() =>
                    act(`/issues/${selected.id}/review`, "POST", {
                      rating,
                      review: result,
                    })
                  }
                >
                  Gửi đánh giá
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
function FormModal({ page, form, set, close, act, api }) {
  const [apartments, setApartments] = useState([]);
  const [apartmentSearch, setApartmentSearch] = useState("");
  useEffect(() => {
    if (page === "billing" || page === "users")
      api("/apartments")
        .then(setApartments)
        .catch(() => {});
  }, [page]);
  useEffect(() => {
    if (form.apartment_id && apartments.length) {
      const match = apartments.find(
        (a) => Number(a.id) === Number(form.apartment_id),
      );
      if (match) setApartmentSearch(match.code);
    }
  }, [form.apartment_id, apartments]);
  const save = async (e) => {
    e.preventDefault();
    if (
      page === "billing" &&
      form.billing_mode === "manual" &&
      !form.apartment_id
    )
      return window.alert("Hãy chọn mã căn hộ từ danh sách gợi ý.");
    if (page === "users" && apartmentSearch && !form.apartment_id)
      return window.alert(
        "Hãy chọn đúng mã căn hộ từ danh sách gợi ý, hoặc xóa nội dung nếu không gán căn hộ.",
      );
    if (page === "issues") {
      let fd = new FormData();
      Object.entries(form).forEach(([k, v]) => {
        if (k !== "image" && v !== undefined && v !== null) fd.append(k, v);
      });
      if (form.image) fd.append("image", form.image);
      await act("/issues", "POST", fd);
    } else if (page === "users") await act("/users", "POST", form);
    else if (page === "staff")
      await act("/users", "POST", { ...form, role: "technician" });
    else if (page === "apartments") await act("/apartments", "POST", form);
    else if (page === "announcements")
      await act("/announcements", "POST", form);
    else if (page === "amenities")
      await act(
        form.id ? `/amenities/${form.id}` : "/amenities",
        form.id ? "PUT" : "POST",
        form,
      );
    else if (page === "billing")
      await act(
        form.billing_mode === "manual"
          ? "/invoices/manual"
          : "/invoices/generate",
        "POST",
        form,
      );
    else if (page === "fees") await act("/fees", "POST", form);
  };
  const field = (k, t, type = "text", req = false) => (
    <>
      <label>{t}</label>
      <input
        type={type}
        required={req}
        value={form[k] || ""}
        onChange={(e) => set({ ...form, [k]: e.target.value })}
      />
    </>
  );
  return (
    <div className="modal-bg">
      <form className="modal" onSubmit={save}>
        <button type="button" className="x" onClick={close}>
          <X />
        </button>
        <small className="eyebrow">RESIHUB</small>
        <h2>
          {
            {
              issues: "Gửi phản ánh sự cố",
              fees: "Thêm danh mục phí",
              users: "Tạo tài khoản",
              staff: "Thêm nhân viên kỹ thuật",
              apartments: "Thêm căn hộ",
              announcements: "Tạo thông báo",
              amenities: form.id ? "Chỉnh sửa tiện ích" : "Thêm tiện ích",
              billing:
                form.billing_mode === "manual"
                  ? "Tạo hóa đơn thủ công"
                  : "Tạo hóa đơn theo danh mục phí",
            }[page]
          }
        </h2>
        {page === "issues" && (
          <>
            {field("category", "Loại sự cố")}{" "}
            {field("location", "Vị trí", "text", true)}
            <label>Mô tả chi tiết</label>
            <textarea
              required
              value={form.description || ""}
              onChange={(e) => set({ ...form, description: e.target.value })}
            />
            <label>Mức ưu tiên</label>
            <select
              onChange={(e) => set({ ...form, priority: e.target.value })}
            >
              <option value="medium">Trung bình</option>
              <option value="high">Cao</option>
              <option value="low">Thấp</option>
            </select>
            <label>Ảnh minh họa</label>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => set({ ...form, image: e.target.files[0] })}
            />
          </>
        )}
        {(page === "users" || page === "staff") && (
          <>
            {field("full_name", "Họ và tên", "text", true)}
            {field("email", "Email", "email")}
            {field("phone", "Số điện thoại")}
            {field("password", "Mật khẩu", "password", true)}
            {page === "users" ? (
              <>
                <label>Vai trò</label>
                <select
                  value={form.role || "resident"}
                  onChange={(e) => set({ ...form, role: e.target.value })}
                >
                  <option value="resident">Cư dân</option>
                  <option value="technician">Nhân viên kỹ thuật</option>
                  <option value="manager">Ban quản lý</option>
                </select>
              </>
            ) : (
              <input type="hidden" value="technician" />
            )}
            {page === "users" && (
              <>
                <label>Tìm/chọn mã căn hộ (nếu có)</label>
                <input
                  list="form-apartment-options"
                  placeholder="Ví dụ A101"
                  value={apartmentSearch}
                  onChange={(e) => {
                    const value = e.target.value;
                    setApartmentSearch(value);
                    const found = apartments.find(
                      (a) =>
                        String(a.code).toLowerCase() ===
                        value.trim().toLowerCase(),
                    );
                    set({ ...form, apartment_id: found ? found.id : "" });
                  }}
                />
                <datalist id="form-apartment-options">
                  {apartments.map((a) => (
                    <option key={a.id} value={a.code}>
                      {a.building || ""} · Tầng {a.floor_no}
                    </option>
                  ))}
                </datalist>
              </>
            )}
            {page === "staff" && field("specialty", "Chuyên môn kỹ thuật")}
          </>
        )}
        {page === "apartments" && (
          <>
            {field("code", "Mã căn hộ", "text", true)}
            {field("building", "Tòa nhà")}
            {field("floor_no", "Tầng", "number", true)}
            {field("area", "Diện tích m²", "number", true)}
            <label>Trạng thái</label>
            <select onChange={(e) => set({ ...form, status: e.target.value })}>
              <option value="vacant">Trống</option>
              <option value="occupied">Đang sử dụng</option>
            </select>
          </>
        )}
        {page === "announcements" && (
          <>
            {field("title", "Tiêu đề", "text", true)}
            <label>Nội dung</label>
            <textarea
              required
              value={form.content || ""}
              onChange={(e) => set({ ...form, content: e.target.value })}
            />
            <p className="muted">
              Thông báo được gửi đến tất cả tài khoản đang hoạt động theo cấu
              trúc database hiện tại.
            </p>
          </>
        )}
        {page === "amenities" && (
          <>
            {field("name", "Tên tiện ích", "text", true)}
            {field("location", "Vị trí")}
            <label>Trạng thái</label>
            <select
              value={form.status || "available"}
              onChange={(e) => set({ ...form, status: e.target.value })}
            >
              <option value="available">Đang hoạt động</option>
              <option value="maintenance">Đang bảo trì</option>
              <option value="unavailable">Tạm ngưng</option>
            </select>
            <label>Mô tả</label>
            <textarea
              value={form.description || ""}
              onChange={(e) => set({ ...form, description: e.target.value })}
            />
          </>
        )}
        {page === "fees" && (
          <>
            {field("name", "Tên khoản phí", "text", true)}
            {field("unit_price", "Đơn giá (VNĐ)", "number", true)}
            {field("unit", "Đơn vị tính")}
            <label>Mô tả</label>
            <textarea
              value={form.description || ""}
              onChange={(e) => set({ ...form, description: e.target.value })}
            />
          </>
        )}
        {page === "billing" && (
          <>
            <label>Cách tạo hóa đơn</label>
            <select
              value={form.billing_mode || "automatic"}
              onChange={(e) => set({ ...form, billing_mode: e.target.value })}
            >
              <option value="automatic">Tự động theo danh mục phí</option>
              <option value="manual">Nhập hóa đơn thủ công</option>
            </select>
            {form.billing_mode === "manual" ? (
              <>
                <label>Tìm/chọn mã căn hộ</label>
                <input
                  list="invoice-apartment-options"
                  placeholder="Nhập mã căn hộ, ví dụ A101"
                  required
                  value={apartmentSearch}
                  onChange={(e) => {
                    const value = e.target.value;
                    setApartmentSearch(value);
                    const found = apartments.find(
                      (a) =>
                        String(a.code).toLowerCase() ===
                        value.trim().toLowerCase(),
                    );
                    set({ ...form, apartment_id: found ? found.id : "" });
                  }}
                />
                <datalist id="invoice-apartment-options">
                  {apartments.map((a) => (
                    <option key={a.id} value={a.code}>
                      {a.building || ""} · Tầng {a.floor_no}
                    </option>
                  ))}
                </datalist>
                {field("title", "Nội dung hóa đơn", "text", true)}
                {field("amount", "Số tiền (VNĐ)", "number", true)}
                {field("due_date", "Hạn thanh toán", "date", true)}
                <p className="muted">
                  Tạo một hóa đơn cho căn hộ được nhập ở trên.
                </p>
              </>
            ) : (
              <>
                {field("period", "Kỳ thanh toán (VD: 12/2026)", "text", true)}
                {field("due_date", "Hạn thanh toán", "date", true)}
                <p className="muted">
                  Hệ thống tính tiền từ danh mục phí đang hoạt động. Với phí
                  điện/nước, cần có chỉ số của kỳ tương ứng.
                </p>
              </>
            )}
          </>
        )}
        <button className="primary block">Lưu thông tin</button>
      </form>
    </div>
  );
}
function Profile({ user, data }) {
  return (
    <div className="page">
      <small className="eyebrow">HỒ SƠ CƯ DÂN</small>
      <h1>Căn hộ & hồ sơ</h1>
      <div className="columns">
        <section className="panel">
          <h3>Thông tin cá nhân</h3>
          <div className="profile">
            <div className="avatar large">{user.full_name[0]}</div>
            <div>
              <h2>{user.full_name}</h2>
              {user.email}
            </div>
          </div>
          <p>Điện thoại: {user.phone || "Chưa cập nhật"}</p>
          <p>Email: {user.email || "Chưa cập nhật"}</p>
          <h3>Thành viên cùng căn hộ</h3>
          {(data?.members || []).map((m) => (
            <div className="line">
              <b>{m.full_name}</b>
              <small>{m.phone || m.email || ""}</small>
            </div>
          ))}
        </section>
        <section className="panel">
          <h3>Thông tin căn hộ</h3>
          <div className="apt">
            <Building2 size={48} />
            <div>
              <b>{data?.apartment?.code || "Chưa gán căn hộ"}</b>
              <span>{data?.apartment?.building}</span>
              <small>
                Tầng {data?.apartment?.floor_no} · {data?.apartment?.area} m²
              </small>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
function Reports({ data }) {
  return (
    <div className="page">
      <small className="eyebrow">PHÂN TÍCH DỮ LIỆU</small>
      <h1>Báo cáo & thống kê thu chi</h1>
      <div className="stats">
        {[
          [Wallet, "Tổng thu", money(data?.revenue), "green"],
          [AlertCircle, "Công nợ", money(data?.debt), "gold"],
          [Package, "Tổng chi", money(data?.expenses), "purple"],
          [ChartNoAxesCombined, "Chênh lệch", money(data?.balance), "blue"],
        ].map(([I, t, v, c]) => (
          <Stat Icon={I} title={t} value={v} tone={c} />
        ))}
      </div>
      <div className="columns">
        <section className="panel">
          <PanelTitle title="Doanh thu theo tháng" />
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data?.byMonth || []}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="month" />
              <YAxis />
              <Tooltip formatter={(v) => money(v)} />
              <Bar dataKey="revenue" fill="#397bd5" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel">
          <PanelTitle title="Sự cố theo trạng thái" />
          {(data?.byIssue || []).map((x) => (
            <div className="line">
              {labels[x.status] || x.status}
              <b>{x.count}</b>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
function SettingsView({ api, note }) {
  const [o, O] = useState(""),
    [n, N] = useState(""),
    [a, A] = useState("");
  const save = async (e) => {
    e.preventDefault();
    if (n !== a) return note("Mật khẩu xác nhận không khớp.");
    try {
      let d = await api("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ old_password: o, new_password: n }),
      });
      note(d.message);
      O("");
      N("");
      A("");
    } catch (e) {
      note(e.message);
    }
  };
  return (
    <div className="page">
      <small className="eyebrow">TÀI KHOẢN</small>
      <h1>Cài đặt bảo mật</h1>
      <form className="panel settings" onSubmit={save}>
        <h3>Đổi mật khẩu</h3>
        <label>Mật khẩu hiện tại</label>
        <input
          type="password"
          value={o}
          onChange={(e) => O(e.target.value)}
          required
        />
        <label>Mật khẩu mới</label>
        <input
          type="password"
          minLength="8"
          value={n}
          onChange={(e) => N(e.target.value)}
          required
        />
        <label>Xác nhận mật khẩu mới</label>
        <input
          type="password"
          value={a}
          onChange={(e) => A(e.target.value)}
          required
        />
        <button className="primary">Cập nhật mật khẩu</button>
      </form>
    </div>
  );
}
