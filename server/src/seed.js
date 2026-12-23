import dotenv from "dotenv";
dotenv.config();

import bcrypt from "bcryptjs";
import { query, pool } from "./db.js";

async function addUser(full_name, email, password, role, apartment_id = null) {
  const phone = {
    manager: "0900000001",
    technician: "0900000002",
    resident: "0900000003",
  }[role];
  const exists = await query("SELECT id FROM users WHERE email = ?", [email]);

  if (exists.length) return exists[0].id;

  const password_hash = await bcrypt.hash(password, 12);

  const result = await query(
    `INSERT INTO users
    (full_name, email, phone, password_hash, role, status, apartment_id)
    VALUES (?, ?, ?, ?, ?, 'active', ?)`,
    [full_name, email, phone, password_hash, role, apartment_id],
  );

  return result.insertId;
}

async function seed() {
  try {
    // Tạo căn hộ mẫu nếu chưa có
    let apartments = await query("SELECT id FROM apartments WHERE code = ?", [
      "A-1205",
    ]);

    let apartmentId = apartments[0]?.id;

    if (!apartmentId) {
      const result = await query(
        `INSERT INTO apartments
        (code, building, floor_no, area, status)
        VALUES (?, ?, ?, ?, ?)`,
        ["A-1205", "Tòa A", 12, 85, "occupied"],
      );

      apartmentId = result.insertId;
    }

    // Tạo tài khoản demo
    const adminId = await addUser(
      "Trần Văn B",
      "admin@resihub.vn",
      "Admin@123",
      "manager",
    );

    const technicianId = await addUser(
      "Nguyễn Văn K",
      "kythuat@resihub.vn",
      "Tech@123",
      "technician",
    );

    await addUser(
      "Lê Thị C",
      "cudan@resihub.vn",
      "Resident@123",
      "resident",
      apartmentId,
    );

    // Hồ sơ nhân viên kỹ thuật
    const profiles = await query(
      "SELECT id FROM staff_profiles WHERE user_id = ?",
      [technicianId],
    );

    if (!profiles.length) {
      await query(
        `INSERT INTO staff_profiles
        (user_id, position, department)
        VALUES (?, ?, ?)`,
        [technicianId, "Nhân viên kỹ thuật", "Điện nước"],
      );
    }

    // Phí dịch vụ
    const demoFees = [
      ["Phí quản lý", 8000, "m²"],
      ["Phí gửi xe", 100000, "tháng"],
      ["Tiền nước", 15000, "m³"],
      ["Tiền điện", 3500, "kWh"],
    ];

    for (const fee of demoFees) {
      const old = await query("SELECT id FROM fees WHERE name = ? LIMIT 1", [
        fee[0],
      ]);

      if (old.length) {
        await query(
          "UPDATE fees SET unit_price = ?, unit = ?, active = 1 WHERE id = ?",
          [fee[1], fee[2], old[0].id],
        );
      } else {
        await query(
          "INSERT INTO fees(name, unit_price, unit) VALUES(?, ?, ?)",
          fee,
        );
      }
    }

    // Tiện ích
    const amenities = [
      ["Hồ bơi", "Hồ bơi cư dân", "Tầng 3"],
      ["Phòng gym", "Phòng tập thể thao", "Tầng 2"],
      ["Bãi đỗ xe", "Khu vực gửi xe", "Tầng hầm"],
      ["Phòng sinh hoạt cộng đồng", "Không gian sinh hoạt", "Tòa A"],
    ];

    for (const item of amenities) {
      const old = await query(
        "SELECT id FROM amenities WHERE name = ? LIMIT 1",
        [item[0]],
      );

      if (!old.length) {
        await query(
          `INSERT INTO amenities
          (name, description, location)
          VALUES (?, ?, ?)`,
          item,
        );
      }
    }

    // Thông báo
    const announcements = await query("SELECT id FROM announcements LIMIT 1");

    if (!announcements.length) {
      await query(
        `INSERT INTO announcements
        (title, content, author_id, status)
        VALUES (?, ?, ?, 'published')`,
        [
          "Thông báo phí dịch vụ tháng 12",
          "Kính mời cư dân kiểm tra hóa đơn phí dịch vụ tháng 12/2026.",
          adminId,
        ],
      );
    }

    console.log("Seed completed successfully.");
  } catch (error) {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

seed();
