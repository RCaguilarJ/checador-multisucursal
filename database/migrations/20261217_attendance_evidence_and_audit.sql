-- Ejecutar después de 20261216_employee_weekly_schedules.sql en bases existentes.
-- Permite varios horarios por día/sucursal y conserva evidencia de entrada/salida
-- junto con el historial verificable de correcciones administrativas.
-- Antes de aplicar, resuelve manualmente posibles usuarios con más de una entrada
-- abierta; la restricción nueva impide esa situación y no elimina fichajes.

ALTER TABLE employee_weekly_schedules
  DROP INDEX uq_employee_weekly_schedule_version,
  ADD COLUMN shift_name VARCHAR(100) NOT NULL DEFAULT 'Turno' AFTER day_of_week,
  ADD UNIQUE KEY uq_employee_weekly_shift_version
    (user_id, branch_id, day_of_week, scheduled_start, valid_from);

ALTER TABLE users
  ADD COLUMN pin_lookup_hash CHAR(64) NULL AFTER pin_hash,
  ADD UNIQUE KEY uq_users_pin_lookup (pin_lookup_hash);

ALTER TABLE attendance_logs
  ADD COLUMN employee_name_snapshot VARCHAR(160) NULL AFTER user_id,
  ADD COLUMN employee_code_snapshot VARCHAR(40) NULL AFTER employee_name_snapshot,
  ADD COLUMN employee_email_snapshot VARCHAR(254) NULL AFTER employee_code_snapshot;

UPDATE attendance_logs al
INNER JOIN users u ON u.id = al.user_id
SET al.employee_name_snapshot = u.full_name,
    al.employee_code_snapshot = u.employee_code,
    al.employee_email_snapshot = COALESCE(u.email, '');

ALTER TABLE attendance_logs
  MODIFY COLUMN employee_name_snapshot VARCHAR(160) NOT NULL,
  MODIFY COLUMN employee_code_snapshot VARCHAR(40) NOT NULL,
  MODIFY COLUMN employee_email_snapshot VARCHAR(254) NOT NULL;

ALTER TABLE attendance_logs
  ADD COLUMN check_out_lat DECIMAL(10, 7) NULL AFTER check_in_device_info,
  ADD COLUMN check_out_lng DECIMAL(10, 7) NULL AFTER check_out_lat,
  ADD COLUMN check_out_distance_meters DECIMAL(10, 2) NULL AFTER check_out_lng,
  ADD COLUMN check_out_is_within_geofence BOOLEAN NULL AFTER check_out_distance_meters,
  ADD COLUMN check_out_photo_key VARCHAR(255) NULL AFTER check_out_is_within_geofence,
  ADD COLUMN check_out_photo_sha256 CHAR(64) NULL AFTER check_out_photo_key,
  ADD COLUMN check_out_device_info VARCHAR(200) NULL AFTER check_out_photo_sha256;

ALTER TABLE attendance_logs
  ADD COLUMN open_user_id BIGINT UNSIGNED GENERATED ALWAYS AS (
    CASE WHEN check_out_at IS NULL THEN user_id ELSE NULL END
  ) STORED,
  ADD UNIQUE KEY uq_attendance_one_open_per_user (open_user_id);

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

INSERT INTO attendance_integrity_chain (id, last_hash)
SELECT 1, COALESCE(
  (SELECT integrity_hash FROM attendance_logs ORDER BY id DESC LIMIT 1),
  'GENESIS_BLOCK_2027'
);
