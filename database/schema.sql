-- Esquema completo para instalaciones nuevas de checador_multisucursal.
-- Para una base existente, aplica las migraciones versionadas en orden.
SET NAMES utf8mb4;

CREATE TABLE branches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  address VARCHAR(255) NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  geofence_radius_meters SMALLINT UNSIGNED NOT NULL DEFAULT 50,
  timezone VARCHAR(64) NOT NULL DEFAULT 'America/Mexico_City',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_branches_name (name),
  KEY ix_branches_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NULL,
  employee_code VARCHAR(40) NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NULL,
  pin_hash VARCHAR(255) NULL,
  pin_lookup_hash CHAR(64) NULL,
  role ENUM('ADMIN', 'MANAGER', 'EMPLOYEE', 'KIOSK') NOT NULL,
  privacy_notice_accepted_at DATETIME NULL,
  privacy_notice_version VARCHAR(40) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_employee_code (employee_code),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_pin_lookup (pin_lookup_hash),
  KEY ix_users_branch_role_active (branch_id, role, is_active),
  CONSTRAINT fk_users_branch FOREIGN KEY (branch_id) REFERENCES branches (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE shift_templates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  grace_period_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  PRIMARY KEY (id),
  UNIQUE KEY uq_shift_templates_branch_name (branch_id, name),
  CONSTRAINT fk_shift_templates_branch FOREIGN KEY (branch_id) REFERENCES branches (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employee_schedules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  employee_name_snapshot VARCHAR(160) NOT NULL,
  employee_code_snapshot VARCHAR(40) NOT NULL,
  employee_email_snapshot VARCHAR(254) NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  shift_template_id BIGINT UNSIGNED NULL,
  work_date DATE NOT NULL,
  scheduled_start DATETIME NOT NULL,
  scheduled_end DATETIME NOT NULL,
  is_day_off BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employee_schedule_date_shift (user_id, branch_id, work_date, scheduled_start),
  KEY ix_employee_schedules_lookup (user_id, branch_id, work_date, is_day_off),
  CONSTRAINT fk_employee_schedules_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_employee_schedules_branch FOREIGN KEY (branch_id) REFERENCES branches (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_employee_schedules_template FOREIGN KEY (shift_template_id) REFERENCES shift_templates (id)
    ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employee_weekly_schedules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL COMMENT '1=lunes, 2=martes, ..., 7=domingo',
  shift_name VARCHAR(100) NOT NULL DEFAULT 'Turno',
  scheduled_start TIME NOT NULL,
  scheduled_end TIME NOT NULL,
  grace_period_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employee_weekly_shift_version
    (user_id, branch_id, day_of_week, scheduled_start, valid_from),
  KEY ix_employee_weekly_schedule_lookup
    (user_id, branch_id, day_of_week, valid_from, valid_to),
  CONSTRAINT fk_employee_weekly_schedule_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_employee_weekly_schedule_branch FOREIGN KEY (branch_id) REFERENCES branches (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE attendance_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  schedule_id BIGINT UNSIGNED NULL,
  work_date DATE NOT NULL,
  check_in_at DATETIME NOT NULL,
  check_out_at DATETIME NULL,
  check_in_lat DECIMAL(10, 7) NOT NULL,
  check_in_lng DECIMAL(10, 7) NOT NULL,
  check_in_distance_meters DECIMAL(10, 2) NOT NULL,
  check_in_is_within_geofence BOOLEAN NOT NULL,
  check_in_photo_key VARCHAR(255) NOT NULL,
  check_in_photo_sha256 CHAR(64) NOT NULL,
  check_in_device_info VARCHAR(200) NULL,
  check_out_lat DECIMAL(10, 7) NULL,
  check_out_lng DECIMAL(10, 7) NULL,
  check_out_distance_meters DECIMAL(10, 2) NULL,
  check_out_is_within_geofence BOOLEAN NULL,
  check_out_photo_key VARCHAR(255) NULL,
  check_out_photo_sha256 CHAR(64) NULL,
  check_out_device_info VARCHAR(200) NULL,
  open_user_id BIGINT UNSIGNED GENERATED ALWAYS AS (
    CASE WHEN check_out_at IS NULL THEN user_id ELSE NULL END
  ) STORED,
  late_minutes INT UNSIGNED NOT NULL DEFAULT 0,
  grace_period_snapshot SMALLINT UNSIGNED NULL,
  scheduled_start_snapshot DATETIME NULL,
  scheduled_end_snapshot DATETIME NULL,
  integrity_hash CHAR(64) NOT NULL,
  status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_attendance_user_work_date (user_id, work_date, check_in_at),
  KEY ix_attendance_branch_work_date (branch_id, work_date, check_in_at),
  KEY ix_attendance_open_user (user_id, check_out_at),
  KEY ix_attendance_schedule (schedule_id),
  UNIQUE KEY uq_attendance_one_open_per_user (open_user_id),
  CONSTRAINT fk_attendance_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_branch FOREIGN KEY (branch_id) REFERENCES branches (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_schedule FOREIGN KEY (schedule_id) REFERENCES employee_schedules (id)
    ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE attendance_audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  attendance_log_id BIGINT UNSIGNED NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  before_values JSON NOT NULL,
  after_values JSON NOT NULL,
  previous_hash CHAR(64) NOT NULL,
  audit_hash CHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_attendance_audit_record (attendance_log_id, created_at),
  KEY ix_attendance_audit_actor (actor_user_id, created_at),
  CONSTRAINT fk_attendance_audit_record FOREIGN KEY (attendance_log_id) REFERENCES attendance_logs (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE attendance_integrity_chain (
  id TINYINT UNSIGNED NOT NULL,
  last_hash CHAR(64) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO attendance_integrity_chain (id, last_hash) VALUES (1, 'GENESIS_BLOCK_2027');
