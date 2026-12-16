-- Ejecutar una vez en la base de datos checador_multisucursal antes de desplegar.
-- Conserva el horario esperado junto a cada fichaje y define el horario semanal recurrente.

ALTER TABLE attendance_logs
  ADD COLUMN scheduled_start_snapshot DATETIME NULL AFTER late_minutes,
  ADD COLUMN scheduled_end_snapshot DATETIME NULL AFTER scheduled_start_snapshot;

CREATE TABLE employee_weekly_schedules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  day_of_week TINYINT UNSIGNED NOT NULL COMMENT '1=lunes, 2=martes, ..., 7=domingo',
  scheduled_start TIME NOT NULL,
  scheduled_end TIME NOT NULL,
  grace_period_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employee_weekly_schedule_version (user_id, day_of_week, valid_from),
  KEY ix_employee_weekly_schedule_lookup
    (user_id, branch_id, day_of_week, valid_from, valid_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
