import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbPool } from "./config/database.js";

if (process.env.NODE_ENV !== "production") {
  dotenv.config();
}

async function bootstrapAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD;
  const fullName = process.env.ADMIN_NAME?.trim() || "Administrador";
  const employeeCode = process.env.ADMIN_EMPLOYEE_CODE?.trim() || "ADMIN-0001";

  if (!email || !password || password.length < 12) {
    throw new Error("Define ADMIN_EMAIL y una ADMIN_PASSWORD de al menos 12 caracteres en el entorno.");
  }

  const db = getDbPool();
  const [admins] = await db.query<RowDataPacket[]>(
    "SELECT id FROM users WHERE role = 'ADMIN' AND is_active = TRUE LIMIT 1"
  );
  if (admins.length > 0) {
    console.log("Ya existe un administrador activo. No se ha modificado ninguna cuenta.");
    return;
  }

  const [existing] = await db.query<RowDataPacket[]>(
    "SELECT id FROM users WHERE email = ? OR employee_code = ? LIMIT 1",
    [email, employeeCode]
  );
  if (existing.length > 0) {
    throw new Error("El correo o el código de empleado ya pertenecen a otra cuenta.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const [result] = await db.execute<ResultSetHeader>(
    `INSERT INTO users
      (branch_id, employee_code, full_name, email, password_hash, role,
       privacy_notice_accepted_at, privacy_notice_version, is_active)
     VALUES (NULL, ?, ?, ?, ?, 'ADMIN', NOW(), 'v1.0-2027', TRUE)`,
    [employeeCode, fullName, email, passwordHash]
  );
  console.log(`Administrador inicial creado (id ${result.insertId}, correo ${email}).`);
}

bootstrapAdmin()
  .catch(() => {
    console.error("No se ha podido crear el administrador inicial. Revisa la configuración y conexión de la base de datos.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await getDbPool().end();
  });

