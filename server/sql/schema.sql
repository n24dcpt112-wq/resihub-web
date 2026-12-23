-- ResiHub database schema (đồng bộ với server/src/index.js)
-- Chạy trên database mới. Database đang sử dụng sẽ được bổ sung cột thiếu khi API khởi động.

CREATE TABLE IF NOT EXISTS apartments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  building VARCHAR(40) DEFAULT 'Tòa A',
  floor_no INT NOT NULL,
  area DECIMAL(10,2) NOT NULL,
  status ENUM('occupied','vacant','maintenance') DEFAULT 'vacant',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  phone VARCHAR(20) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('resident','manager','technician') NOT NULL DEFAULT 'resident',
  status ENUM('pending','active','rejected','disabled') NOT NULL DEFAULT 'pending',
  apartment_id INT NULL,
  failed_logins INT NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_apartment (apartment_id)
);

CREATE TABLE IF NOT EXISTS fees (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit VARCHAR(30) DEFAULT 'tháng',
  description TEXT,
  active TINYINT(1) DEFAULT 1
);

CREATE TABLE IF NOT EXISTS invoices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  apartment_id INT NOT NULL,
  title VARCHAR(150) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  due_date DATE NULL,
  status ENUM('unpaid','paid','overdue') DEFAULT 'unpaid',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_invoices_apartment (apartment_id)
);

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
);

CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  payment_method VARCHAR(50) NOT NULL,
  transaction_code VARCHAR(100) NOT NULL UNIQUE,
  paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS issues (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  apartment_id INT NOT NULL,
  title VARCHAR(150) NOT NULL,
  description TEXT NULL,
  status ENUM('pending','assigned','processing','pending_review','completed','rejected','cancelled') DEFAULT 'pending',
  category VARCHAR(80) NULL,
  location VARCHAR(180) NULL,
  priority ENUM('low','medium','high','urgent') DEFAULT 'medium',
  technician_id INT NULL,
  expected_date DATE NULL,
  result TEXT NULL,
  after_image VARCHAR(255) NULL,
  image_path VARCHAR(255) NULL,
  reject_reason TEXT NULL,
  rating INT NULL,
  review TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_issues_user (user_id),
  INDEX idx_issues_technician (technician_id),
  INDEX idx_issues_apartment (apartment_id)
);

CREATE TABLE IF NOT EXISTS issue_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  issue_id INT NOT NULL,
  user_id INT NOT NULL,
  old_status VARCHAR(30) NULL,
  new_status VARCHAR(30) NULL,
  note TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_issue_logs_issue (issue_id)
);

CREATE TABLE IF NOT EXISTS issue_costs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  issue_id INT NOT NULL,
  description VARCHAR(200) NULL,
  amount DECIMAL(12,2) NOT NULL,
  created_by INT NULL,
  applied_invoice_id INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_issue_costs_issue (issue_id)
);

CREATE TABLE IF NOT EXISTS staff_profiles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  position VARCHAR(100) NULL,
  department VARCHAR(100) NULL,
  hire_date DATE NULL,
  salary DECIMAL(12,2) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS meter_readings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  apartment_id INT NOT NULL,
  user_id INT NULL,
  meter_type ENUM('electricity','water') NOT NULL,
  old_value DECIMAL(12,2) DEFAULT 0,
  new_value DECIMAL(12,2) NOT NULL,
  reading_date DATE NOT NULL,
  note TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_meter_reading (apartment_id,meter_type,reading_date)
);

CREATE TABLE IF NOT EXISTS amenities (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description TEXT NULL,
  location VARCHAR(150) NULL,
  status ENUM('available','maintenance','unavailable') DEFAULT 'available',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  content TEXT NOT NULL,
  author_id INT NULL,
  status ENUM('draft','published') DEFAULT 'published',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  announcement_id INT NOT NULL,
  user_id INT NOT NULL,
  read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_announcement_read (announcement_id,user_id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(150) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  category VARCHAR(80) NULL,
  description TEXT NULL,
  created_by INT NULL,
  incurred_at DATE NULL,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  approved_by INT NULL,
  approved_at DATETIME NULL,
  rejection_reason TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_expenses_status_date (status,incurred_at)
);

CREATE TABLE IF NOT EXISTS amenity_bookings (id INT AUTO_INCREMENT PRIMARY KEY, amenity_id INT NOT NULL, user_id INT NOT NULL, booking_date DATE NOT NULL, slot VARCHAR(20) NOT NULL, status VARCHAR(12) NOT NULL DEFAULT 'pending', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
