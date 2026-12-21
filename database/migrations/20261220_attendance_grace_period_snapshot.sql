-- Ejecutar una vez en la base existente antes de desplegar esta versión.
-- Conserva la tolerancia que se aplicó al calcular el retraso de cada fichaje nuevo.
SET @schema_name = DATABASE();

SELECT COUNT(*) INTO @column_exists
FROM information_schema.columns
WHERE table_schema = @schema_name
  AND table_name = 'attendance_logs'
  AND column_name = 'grace_period_snapshot';

SET @ddl = IF(
  @column_exists = 0,
  'ALTER TABLE attendance_logs ADD COLUMN grace_period_snapshot SMALLINT UNSIGNED NULL AFTER late_minutes',
  'SELECT 1'
);

PREPARE migration_stmt FROM @ddl;
EXECUTE migration_stmt;
DEALLOCATE PREPARE migration_stmt;
