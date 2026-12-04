-- Ejecutar en phpMyAdmin con la base de datos checador_multisucursal seleccionada.
-- Crea los cuatro centros de trabajo y una cuenta ADMIN inicial.
-- El usuario no se reemplaza si ya existe el correo o el código ADMIN-0001.
-- Credenciales iniciales incluidas al final del archivo: cámbialas después de entrar.

USE checador_multisucursal;

INSERT INTO branches
  (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active)
SELECT 'Restaurante Matriz', 'Av. Vallarta 1450, Guadalajara, Jal.', 20.67461200, -103.37684500, 50, 'America/Mexico_City', TRUE
WHERE NOT EXISTS (SELECT 1 FROM branches WHERE name = 'Restaurante Matriz');

INSERT INTO branches
  (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active)
SELECT 'Cafetería 1 - Centro', 'Calle Morelos 210, Guadalajara, Jal.', 20.67689100, -103.34712300, 40, 'America/Mexico_City', TRUE
WHERE NOT EXISTS (SELECT 1 FROM branches WHERE name = 'Cafetería 1 - Centro');

INSERT INTO branches
  (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active)
SELECT 'Cafetería 2 - Chapalita', 'Av. Guadalupe 890, Zapopan, Jal.', 20.66810400, -103.39871200, 40, 'America/Mexico_City', TRUE
WHERE NOT EXISTS (SELECT 1 FROM branches WHERE name = 'Cafetería 2 - Chapalita');

INSERT INTO branches
  (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active)
SELECT 'Cafetería 3 - Tlaquepaque', 'Calle Independencia 115, San Pedro Tlaquepaque, Jal.', 20.63984500, -103.31190200, 40, 'America/Mexico_City', TRUE
WHERE NOT EXISTS (SELECT 1 FROM branches WHERE name = 'Cafetería 3 - Tlaquepaque');

INSERT INTO users
  (branch_id, employee_code, full_name, email, password_hash, pin_hash, role,
   privacy_notice_accepted_at, privacy_notice_version, is_active)
SELECT NULL, 'ADMIN-0001', 'Administrador principal', 'admin@franquicia.local',
       '$2b$12$F0x8btUu619wfC2bHjA.Ge4yOMHoCPKNxxGxSg6V.7R0H/XyQ86Gm',
       NULL, 'ADMIN', NOW(), 'v1.0-2027', TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM users
  WHERE email = 'admin@franquicia.local' OR employee_code = 'ADMIN-0001'
);

-- Comprueba el resultado después de ejecutar el script.
SELECT id, employee_code, full_name, email, role, is_active
FROM users
WHERE email = 'admin@franquicia.local';

-- Inicio de sesión inicial:
-- Correo: admin@franquicia.local
-- Contraseña:  
