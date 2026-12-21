SET FOREIGN_KEY_CHECKS = 0;
SET NAMES utf8mb4;

-- Ejecutar seleccionando la base de datos correcta en phpMyAdmin.
-- En la base mostrada faltan estas dos tablas. No modifica las tablas existentes.

-- Auditoría de correcciones administrativas.
-- Sin claves foráneas: el hosting reportó incompatibilidad entre los tipos
-- de ID de esta tabla y las tablas existentes attendance_logs/users.
CREATE TABLE IF NOT EXISTS attendance_audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  attendance_log_id BIGINT UNSIGNED NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  before_values JSON NOT NULL,
  after_values JSON NOT NULL,
  previous_hash CHAR(64) NOT NULL,
  audit_hash CHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,son c
  PRIMARY KEY (id),
  KEY ix_attendance_audit_record (attendance_log_id, created_at),
  KEY ix_attendance_audit_actor (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cadena serializada de integridad utilizada por el endpoint de entrada.
CREATE TABLE IF NOT EXISTS attendance_integrity_chain (
  id TINYINT UNSIGNED NOT NULL,
  last_hash CHAR(64) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Inserta solo el estado inicial faltante; conserva cualquier cadena existente.
INSERT INTO attendance_integrity_chain (id, last_hash)
VALUES (
  1,
  COALESCE(
    (SELECT integrity_hash FROM attendance_logs ORDER BY id DESC LIMIT 1),
    'GENESIS_BLOCK_2027'
  )
)
ON DUPLICATE KEY UPDATE id = id;

-- Verificación de las tablas que esta migración crea.
SHOW TABLES LIKE 'attendance_audit_logs';
SHOW TABLES LIKE 'attendance_integrity_chain';
SELECT id FROM attendance_integrity_chain WHERE id = 1;
SELECT COUNT(*) AS audit_rows FROM attendance_audit_logs;

SET FOREIGN_KEY_CHECKS = 1;
