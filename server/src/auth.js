import jwt from "jsonwebtoken";

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      name: user.full_name,
      email: user.email,
    },
    process.env.JWT_SECRET,
    { expiresIn: "12h" },
  );
}

export function auth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer "))
    return res.status(401).json({ message: "Vui lòng đăng nhập." });
  try {
    req.user = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Phiên đăng nhập hết hạn." });
  }
}

// allow tự xác thực nếu route chưa gắn auth trước đó.
export const allow =
  (...roles) =>
  (req, res, next) => {
    const checkRole = () =>
      roles.includes(req.user?.role)
        ? next()
        : res.status(403).json({
            message: "Bạn không có quyền thực hiện thao tác này.",
          });

    if (req.user) return checkRole();
    return auth(req, res, checkRole);
  };
