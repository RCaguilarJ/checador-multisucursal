import dotenv from "dotenv";
import { createRequire } from "node:module";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbPool } from "./config/database.js";
import { hashKioskPinLookup } from "./modules/auth/auth.service.js";

if (process.env.NODE_ENV !== "production") {
  dotenv.config();
}

const require = createRequire(import.meta.url);
const bcrypt = require("bcryptjs") as {
  hash(value: string, rounds: number): Promise<string>;
};

export type BranchSeed = {
  codeName: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
};

const BRANCHES: BranchSeed[] = [
  {
    codeName: "REST-PRINCIPAL",
    name: "Restaurante Matriz",
    address: "Av. Vallarta 1450, Guadalajara, Jal.",
    latitude: 20.674612,
    longitude: -103.376845,
    geofenceRadiusMeters: 50,
  },
  {
    codeName: "CAFE-01",
    name: "Cafetería 1 - Centro",
    address: "Calle Morelos 210, Guadalajara, Jal.",
    latitude: 20.676891,
    longitude: -103.347123,
    geofenceRadiusMeters: 40,
  },
  {
    codeName: "CAFE-02",
    name: "Cafetería 2 - Chapalita",
    address: "Av. Guadalupe 890, Zapopan, Jal.",
    latitude: 20.668104,
    longitude: -103.398712,
    geofenceRadiusMeters: 40,
  },
  {
    codeName: "CAFE-03",
    name: "Cafetería 3 - Tlaquepaque",
    address: "Calle Independencia 115, San Pedro Tlaquepaque, Jal.",
    latitude: 20.639845,
    longitude: -103.311902,
    geofenceRadiusMeters: 40,
  },
];

async function upsertBranch(branch: BranchSeed): Promise<number> {
  const db = getDbPool();
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT id FROM branches WHERE name = ? LIMIT 1",
    [branch.name]
  );

  if (rows.length > 0) {
    const existingId = Number(rows[0]!.id);
    await db.query(
      `UPDATE branches
       SET address = ?, latitude = ?, longitude = ?, geofence_radius_meters = ?, is_active = TRUE
       WHERE id = ?`,
      [
        branch.address,
        branch.latitude,
        branch.longitude,
        branch.geofenceRadiusMeters,
        existingId,
      ]
    );
    return existingId;
  }

  const [result] = await db.query<ResultSetHeader>(
    `INSERT INTO branches (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active)
     VALUES (?, ?, ?, ?, ?, 'America/Mexico_City', TRUE)`,
    [
      branch.name,
      branch.address,
      branch.latitude,
      branch.longitude,
      branch.geofenceRadiusMeters,
    ]
  );
  return result.insertId;
}

async function upsertUser(params: {
  branchId: number | null;
  employeeCode: string;
  fullName: string;
  email: string;
  passwordPlain: string;
  pinPlain?: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE" | "KIOSK";
}): Promise<number> {
  const db = getDbPool();
  const passwordHash = await bcrypt.hash(params.passwordPlain, 10);
  const pinHash = params.pinPlain ? await bcrypt.hash(params.pinPlain, 10) : null;
  const pinLookupHash = params.pinPlain ? hashKioskPinLookup(params.pinPlain) : null;

  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT id FROM users WHERE employee_code = ? LIMIT 1",
    [params.employeeCode]
  );

  if (rows.length > 0) {
    const userId = Number(rows[0]!.id);
    await db.query(
      `UPDATE users
       SET branch_id = ?, full_name = ?, email = ?, password_hash = ?, pin_hash = ?, pin_lookup_hash = ?, role = ?, is_active = TRUE
       WHERE id = ?`,
      [
        params.branchId,
        params.fullName,
        params.email,
        passwordHash,
        pinHash,
        pinLookupHash,
        params.role,
        userId,
      ]
    );
    return userId;
  }

  const [result] = await db.query<ResultSetHeader>(
    `INSERT INTO users
      (branch_id, employee_code, full_name, email, password_hash, pin_hash, pin_lookup_hash, role, privacy_notice_accepted_at, privacy_notice_version, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'v1.0-2027', TRUE)`,
    [
      params.branchId,
      params.employeeCode,
      params.fullName,
      params.email,
      passwordHash,
      pinHash,
      pinLookupHash,
      params.role,
    ]
  );
  return result.insertId;
}

async function createDefaultShifts(branchId: number): Promise<number> {
  const db = getDbPool();
  const [existing] = await db.query<RowDataPacket[]>(
    "SELECT id FROM shift_templates WHERE branch_id = ? AND name = 'Turno Cierre' LIMIT 1",
    [branchId]
  );

  if (existing.length > 0) {
    return Number(existing[0]!.id);
  }

  await db.query(
    `INSERT INTO shift_templates (branch_id, name, start_time, end_time, grace_period_minutes)
     VALUES
      (?, 'Turno Apertura', '08:00:00', '16:00:00', 10),
      (?, 'Turno Intermedio', '12:00:00', '20:00:00', 10)`,
    [branchId, branchId]
  );

  const [closingInsert] = await db.query<ResultSetHeader>(
    `INSERT INTO shift_templates (branch_id, name, start_time, end_time, grace_period_minutes)
     VALUES (?, 'Turno Cierre', '15:00:00', '23:30:00', 10)`,
    [branchId]
  );
  return closingInsert.insertId;
}

async function seedWeeklyScheduleForUser(
  userId: number,
  branchId: number,
  shiftTemplateId: number
): Promise<void> {
  const db = getDbPool();
  const today = new Date();

  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(today);
    day.setDate(today.getDate() + offset);

    const yyyy = day.getFullYear();
    const mm = String(day.getMonth() + 1).padStart(2, "0");
    const dd = String(day.getDate()).padStart(2, "0");
    const workDate = `${yyyy}-${mm}-${dd}`;

    const isDayOff = offset === 6 ? 1 : 0;
    const scheduledStart = `${workDate} 15:00:00`;
    const scheduledEnd = `${workDate} 23:30:00`;

    await db.query(
      `INSERT INTO employee_schedules
        (user_id, branch_id, shift_template_id, work_date, scheduled_start, scheduled_end, is_day_off)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        branch_id = VALUES(branch_id),
        shift_template_id = VALUES(shift_template_id),
        scheduled_start = VALUES(scheduled_start),
        scheduled_end = VALUES(scheduled_end),
        is_day_off = VALUES(is_day_off)`,
      [
        userId,
        branchId,
        shiftTemplateId,
        workDate,
        scheduledStart,
        scheduledEnd,
        isDayOff,
      ]
    );
  }
}

async function runSeed(): Promise<void> {
  console.log("Iniciando seed de checador_multisucursal...");

  const branchIds: Record<string, number> = {};
  for (const branch of BRANCHES) {
    branchIds[branch.codeName] = await upsertBranch(branch);
  }

  const restaurantId = branchIds["REST-PRINCIPAL"]!;
  const cafe1Id = branchIds["CAFE-01"]!;
  const cafe2Id = branchIds["CAFE-02"]!;
  const cafe3Id = branchIds["CAFE-03"]!;

  const closingShiftRestId = await createDefaultShifts(restaurantId);
  const closingShiftCafe1Id = await createDefaultShifts(cafe1Id);
  const closingShiftCafe2Id = await createDefaultShifts(cafe2Id);
  const closingShiftCafe3Id = await createDefaultShifts(cafe3Id);

  await upsertUser({
    branchId: null,
    employeeCode: "EMP-0001",
    fullName: "Propietario de la franquicia",
    email: "dueno@franquicia.local",
    passwordPlain: "Admin1234!",
    role: "ADMIN",
  });

  await upsertUser({
    branchId: restaurantId,
    employeeCode: "EMP-0002",
    fullName: "Encargado del restaurante",
    email: "gerente.rest@franquicia.local",
    passwordPlain: "Gerente1234!",
    role: "MANAGER",
  });

  await upsertUser({
    branchId: cafe1Id,
    employeeCode: "EMP-0003",
    fullName: "Encargado de la cafetería Centro",
    email: "gerente.cafe1@franquicia.local",
    passwordPlain: "Gerente1234!",
    role: "MANAGER",
  });

  await upsertUser({
    branchId: restaurantId,
    employeeCode: "KIOSK-REST",
    fullName: "Kiosco Tablet Restaurante",
    email: "kiosko.rest@franquicia.local",
    passwordPlain: "Kiosko1234!",
    role: "KIOSK",
  });

  await upsertUser({
    branchId: cafe1Id,
    employeeCode: "KIOSK-CAFE1",
    fullName: "Kiosco Tablet Café 1",
    email: "kiosko.cafe1@franquicia.local",
    passwordPlain: "Kiosko1234!",
    role: "KIOSK",
  });

  await upsertUser({
    branchId: cafe2Id,
    employeeCode: "KIOSK-CAFE2",
    fullName: "Kiosco Tablet Café 2",
    email: "kiosko.cafe2@franquicia.local",
    passwordPlain: "Kiosko1234!",
    role: "KIOSK",
  });

  await upsertUser({
    branchId: cafe3Id,
    employeeCode: "KIOSK-CAFE3",
    fullName: "Kiosco Tablet Café 3",
    email: "kiosko.cafe3@franquicia.local",
    passwordPlain: "Kiosko1234!",
    role: "KIOSK",
  });

  const empRestId = await upsertUser({
    branchId: restaurantId,
    employeeCode: "EMP-0101",
    fullName: "Carlos Mendoza (Cocina)",
    email: "carlos.mendoza@franquicia.local",
    passwordPlain: "Empleado1234!",
    pinPlain: "1111",
    role: "EMPLOYEE",
  });

  const empCafe1Id = await upsertUser({
    branchId: cafe1Id,
    employeeCode: "EMP-0201",
    fullName: "Valeria Ríos (Especialista en café)",
    email: "valeria.rios@franquicia.local",
    passwordPlain: "Empleado1234!",
    pinPlain: "2222",
    role: "EMPLOYEE",
  });

  const empCafe2Id = await upsertUser({
    branchId: cafe2Id,
    employeeCode: "EMP-0301",
    fullName: "Diego Navarro (Caja)",
    email: "diego.navarro@franquicia.local",
    passwordPlain: "Empleado1234!",
    pinPlain: "3333",
    role: "EMPLOYEE",
  });

  const empCafe3Id = await upsertUser({
    branchId: cafe3Id,
    employeeCode: "EMP-0401",
    fullName: "Sofía Herrera (Especialista en café)",
    email: "sofia.herrera@franquicia.local",
    passwordPlain: "Empleado1234!",
    pinPlain: "4444",
    role: "EMPLOYEE",
  });

  await seedWeeklyScheduleForUser(empRestId, restaurantId, closingShiftRestId);
  await seedWeeklyScheduleForUser(empCafe1Id, cafe1Id, closingShiftCafe1Id);
  await seedWeeklyScheduleForUser(empCafe2Id, cafe2Id, closingShiftCafe2Id);
  await seedWeeklyScheduleForUser(empCafe3Id, cafe3Id, closingShiftCafe3Id);

  console.log("Datos de ejemplo cargados correctamente.");
  process.exit(0);
}

runSeed().catch(() => {
  console.error("Error ejecutando los datos de demostración. Revisa la configuración y conexión de la base de datos.");
  process.exit(1);
});

