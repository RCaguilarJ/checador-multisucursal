-- Ejecutar una sola vez en la base existente antes de desplegar esta versión.
-- Primero comprueba con SHOW COLUMNS que la columna no exista.
-- No consulta information_schema, que puede estar restringido en Hostinger.
ALTER TABLE attendance_logs
  ADD COLUMN grace_period_snapshot SMALLINT UNSIGNED NULL AFTER late_minutes;

SHOW COLUMNS FROM attendance_logs LIKE 'grace_period_snapshot';
