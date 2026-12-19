CREATE TABLE IF NOT EXISTS users (
 id INT AUTO_INCREMENT PRIMARY KEY, full_name VARCHAR(120) NOT NULL, email VARCHAR(150) NULL UNIQUE,
 phone VARCHAR(20) UNIQUE, password_hash VARCHAR(255) NOT NULL,
 role ENUM('resident','manager','technician') NOT NULL DEFAULT 'resident',
 status ENUM('pending','active','rejected','disabled') NOT NULL DEFAULT 'pending',
 apartment_id INT NULL, failed_logins INT NOT NULL DEFAULT 0, locked_until DATETIME NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS apartments (
 id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(30) NOT NULL UNIQUE, building VARCHAR(40) DEFAULT 'Tòa A',
 floor_no INT NOT NULL, area DECIMAL(10,2) NOT NULL, status ENUM('occupied','vacant','maintenance') DEFAULT 'vacant',
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
-- Safe to execute repeatedly. MySQL permits multiple NULL values in a UNIQUE email column.
ALTER TABLE users MODIFY email VARCHAR(150) NULL;
SET @has_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_user_apartment');
SET @ddl = IF(@has_fk = 0, 'ALTER TABLE users ADD CONSTRAINT fk_user_apartment FOREIGN KEY (apartment_id) REFERENCES apartments(id) ON DELETE SET NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CREATE TABLE IF NOT EXISTS fees (
 id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL, unit_price DECIMAL(12,2) NOT NULL,
 unit VARCHAR(30) DEFAULT 'tháng', description TEXT, active BOOLEAN DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS invoices (
 id INT AUTO_INCREMENT PRIMARY KEY, invoice_code VARCHAR(40) NOT NULL UNIQUE, apartment_id INT NOT NULL,
 period VARCHAR(20) NOT NULL, amount DECIMAL(12,2) NOT NULL, due_date DATE NOT NULL,
 status ENUM('unpaid','paid','expired') DEFAULT 'unpaid', details JSON NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_invoice_apartment_period(apartment_id,period),
 FOREIGN KEY (apartment_id) REFERENCES apartments(id)
);
CREATE TABLE IF NOT EXISTS payments (
 id INT AUTO_INCREMENT PRIMARY KEY, invoice_id INT NOT NULL, amount DECIMAL(12,2) NOT NULL,
 method VARCHAR(40) NOT NULL, transaction_code VARCHAR(60) NOT NULL UNIQUE,
 status ENUM('success','failed') DEFAULT 'success', paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (invoice_id) REFERENCES invoices(id)
);
CREATE TABLE IF NOT EXISTS issues (
 id INT AUTO_INCREMENT PRIMARY KEY, issue_code VARCHAR(40) NOT NULL UNIQUE, resident_id INT NOT NULL,
 apartment_id INT NULL, category VARCHAR(60) NOT NULL, location VARCHAR(160) NOT NULL,
 description TEXT NOT NULL, image_path VARCHAR(255) NULL,
 priority ENUM('urgent','high','medium','low') DEFAULT 'medium',
 status ENUM('pending','accepted','in_progress','pending_review','completed','rejected','cancelled','rework') DEFAULT 'pending',
 technician_id INT NULL, expected_date DATE NULL, result TEXT NULL, after_image VARCHAR(255) NULL,
 reject_reason TEXT NULL, rating INT NULL, review TEXT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 FOREIGN KEY (resident_id) REFERENCES users(id), FOREIGN KEY (apartment_id) REFERENCES apartments(id),
 FOREIGN KEY (technician_id) REFERENCES users(id)
);
ALTER TABLE issues MODIFY status ENUM('pending','accepted','in_progress','pending_review','completed','rejected','cancelled','rework') DEFAULT 'pending';
CREATE TABLE IF NOT EXISTS issue_logs (
 id INT AUTO_INCREMENT PRIMARY KEY, issue_id INT NOT NULL, actor_id INT NOT NULL,
 action VARCHAR(80) NOT NULL, note TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (issue_id) REFERENCES issues(id), FOREIGN KEY (actor_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS announcements (
 id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(180) NOT NULL, content TEXT NOT NULL,
 audience ENUM('all','resident','technician') DEFAULT 'all', created_by INT NOT NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS announcement_reads (
 id INT AUTO_INCREMENT PRIMARY KEY, announcement_id INT NOT NULL, user_id INT NOT NULL,
 read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_read(announcement_id,user_id),
 FOREIGN KEY (announcement_id) REFERENCES announcements(id), FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS expenses (
 id INT AUTO_INCREMENT PRIMARY KEY, category VARCHAR(100) NOT NULL, description TEXT NOT NULL,
 amount DECIMAL(12,2) NOT NULL, spent_on DATE NOT NULL, created_by INT NOT NULL,
 FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS amenities (
 id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL, category VARCHAR(80),
 description TEXT, location VARCHAR(160), status ENUM('available','unavailable') DEFAULT 'available'
);
CREATE TABLE IF NOT EXISTS staff_profiles (
 id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL UNIQUE, specialty VARCHAR(120),
 qualification VARCHAR(120), shift_name VARCHAR(60), salary DECIMAL(12,2) NULL,
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Meter readings recorded by technical staff for each apartment and billing period.
CREATE TABLE IF NOT EXISTS meter_readings (
 id INT AUTO_INCREMENT PRIMARY KEY,
 technician_id INT NOT NULL,
 apartment_id INT NOT NULL,
 utility_type ENUM('electricity','water') NOT NULL,
 period VARCHAR(20) NOT NULL,
 start_reading DECIMAL(12,3) NOT NULL,
 end_reading DECIMAL(12,3) NOT NULL,
 usage DECIMAL(12,3) NOT NULL,
 notes TEXT,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_meter_period(apartment_id,utility_type,period),
 FOREIGN KEY (technician_id) REFERENCES users(id),
 FOREIGN KEY (apartment_id) REFERENCES apartments(id)
);

-- Additional material and labor costs attached to an assigned issue.
CREATE TABLE IF NOT EXISTS issue_costs (
 id INT AUTO_INCREMENT PRIMARY KEY,
 issue_id INT NOT NULL,
 technician_id INT NOT NULL,
 reason TEXT NOT NULL,
 materials JSON NULL,
 other_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
 total_cost DECIMAL(12,2) NOT NULL,
 status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
 manager_note TEXT NULL,
 reviewed_by INT NULL,
 reviewed_at TIMESTAMP NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (issue_id) REFERENCES issues(id),
 FOREIGN KEY (technician_id) REFERENCES users(id),
 FOREIGN KEY (reviewed_by) REFERENCES users(id)
);

-- Track approved incident costs after they are transferred to a billing cycle.
SET @has_applied_invoice = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='issue_costs' AND COLUMN_NAME='applied_invoice_id');
SET @ddl = IF(@has_applied_invoice=0, 'ALTER TABLE issue_costs ADD COLUMN applied_invoice_id INT NULL, ADD CONSTRAINT fk_issue_cost_invoice FOREIGN KEY (applied_invoice_id) REFERENCES invoices(id) ON DELETE SET NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
