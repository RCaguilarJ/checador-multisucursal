import fs from "node:fs/promises";
import path from "node:path";
import { createHash, createHmac } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbPool } from "../../config/database.js";
import { getIntegrityHmacSecret } from "../../config/environment.js";
import { CURRENT_PRIVACY_NOTICE_VERSION } from "../auth/auth.service.js";

export type CheckInInput = {
  userId: number;
  pin?: string;
  branchId: number;
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  deviceInfo?: string;
  photoBuffer: Buffer;
  originalFileName?: string;
};

export type CheckInResult = {
  attendanceLogId: number;
  employeeName: string;
  branchName: string;
  serverTime: string;
  workDate: string;
  distanceMeters: number;
  withinGeofence: boolean;
  lateMinutes: number;
  integrityHash: string;
};

export class AttendanceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttendanceValidationError";
  }
}

function isWithinGeofence(
  point: { latitude: number; longitude: number },
  center: { latitude: number; longitude: number },
  radiusMeters: number
): { distanceMeters: number; withinGeofence: boolean } {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latDistance = toRadians(center.latitude - point.latitude);
  const lngDistance = toRadians(center.longitude - point.longitude);
  const lat1 = toRadians(point.latitude);
  const lat2 = toRadians(center.latitude);
  const hav =
    Math.sin(latDistance / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(lngDistance / 2) ** 2;
  const distanceMeters =
    2 * earthRadiusMeters * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav));

  return {
    distanceMeters,
    withinGeofence: distanceMeters <= radiusMeters,
  };
}

function sha256Buffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function generateIntegrityHash(payload: {
  userId: number;
  branchId: number;
  workDate: string;
  checkInIso: string;
  checkInLat: number;
  checkInLng: number;
  checkInPhotoSha256: string;
  previousIntegrityHash: string;
  serverSecret: string;
}): string {
  const canonicalPayload = JSON.stringify(payload, Object.keys(payload).sort());
  return createHmac("sha256", payload.serverSecret)
    .update(canonicalPayload)
    .digest("hex");
}

function formatWorkDateMexico(date: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date); // YYYY-MM-DD
}

function formatSqlDateTimeMexico(date: Date): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
  return parts; // YYYY-MM-DD HH:mm:ss
}

async function resolveEmployee(
  input: CheckInInput
): Promise<{ id: number; fullName: string; privacyAccepted: boolean; role: string; branchId: number | null }> {
  const db = getDbPool();

  if (input.userId > 0) {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, full_name, privacy_notice_accepted_at, privacy_notice_version, role, branch_id
       FROM users
       WHERE id = ? AND is_active = TRUE
       LIMIT 1`,
      [input.userId]
    );
    if (rows.length === 0) {
      throw new Error("Usuario no encontrado o inactivo.");
    }
    const user = rows[0]!;
    return {
      id: Number(user.id),
      fullName: String(user.full_name),
      privacyAccepted: Boolean(user.privacy_notice_accepted_at)
        && user.privacy_notice_version === CURRENT_PRIVACY_NOTICE_VERSION,
      role: String(user.role),
      branchId: user.branch_id === null ? null : Number(user.branch_id),
    };
  }

  throw new Error("La sesión no corresponde a un empleado válido.");
}

export async function processCheckIn(input: CheckInInput): Promise<CheckInResult> {
  const db = getDbPool();
  const nowServer = new Date(); // Hora oficial del servidor

  const employee = await resolveEmployee(input);
  if (employee.role === "EMPLOYEE" && !employee.privacyAccepted) {
    throw new Error(
      "Debes aceptar el aviso de privacidad vigente antes de registrar la asistencia."
    );
  }

  if (!Number.isFinite(input.latitude) || Math.abs(input.latitude) > 90 ||
      !Number.isFinite(input.longitude) || Math.abs(input.longitude) > 180) {
    throw new Error("Las coordenadas GPS están fuera de rango.");
  }

  const [branchRows] = await db.query<RowDataPacket[]>(
    `SELECT id, name, latitude, longitude, geofence_radius_meters
     FROM branches
     WHERE id = ? AND is_active = TRUE
     LIMIT 1`,
    [input.branchId]
  );
  if (branchRows.length === 0) {
    throw new Error("Sucursal no encontrada o inactiva.");
  }

  const branchRow = branchRows[0]!;
  const branch = {
    id: Number(branchRow.id),
    name: String(branchRow.name),
    latitude: Number(branchRow.latitude),
    longitude: Number(branchRow.longitude),
    geofenceRadiusMeters: Number(branchRow.geofence_radius_meters),
  };

  const { distanceMeters, withinGeofence } = isWithinGeofence(
    { latitude: input.latitude, longitude: input.longitude },
    { latitude: branch.latitude, longitude: branch.longitude },
    branch.geofenceRadiusMeters
  );

  if (!withinGeofence) {
    throw new AttendanceValidationError(
      `Estás a ${Math.round(distanceMeters)} m de «${branch.name}» y el radio permitido es de ${branch.geofenceRadiusMeters} m. Actualiza tu ubicación cuando estés en la sucursal.`
    );
  }

  if (employee.role === "EMPLOYEE" && employee.branchId !== branch.id) {
    throw new Error("Solo puedes registrar la asistencia en tu centro de trabajo asignado.");
  }

  const workDate = formatWorkDateMexico(nowServer);
  const checkInSql = formatSqlDateTimeMexico(nowServer);

  // Evita doble registro de entrada pendiente el mismo día
  const [openRows] = await db.query<RowDataPacket[]>(
    `SELECT id FROM attendance_logs
     WHERE user_id = ? AND work_date = ? AND check_out_at IS NULL
     LIMIT 1`,
    [employee.id, workDate]
  );
  if (openRows.length > 0) {
    throw new Error("Ya existe una entrada abierta hoy sin registrar salida.");
  }

  // Buscar turno programado del día y tolerancia
  const [schedRows] = await db.query<RowDataPacket[]>(
    `SELECT es.id, es.scheduled_start, st.grace_period_minutes
     FROM employee_schedules es
     LEFT JOIN shift_templates st ON es.shift_template_id = st.id
     WHERE es.user_id = ? AND es.work_date = ?
     LIMIT 1`,
    [employee.id, workDate]
  );

  let scheduleId: number | null = null;
  let lateMinutes = 0;

  if (schedRows.length > 0) {
    const schedule = schedRows[0]!;
    scheduleId = Number(schedule.id);
    const graceMinutes = Number(schedule.grace_period_minutes ?? 10);
    const scheduledStartDate = new Date(schedule.scheduled_start);
    const diffMinutes = Math.floor(
      (nowServer.getTime() - scheduledStartDate.getTime()) / 60_000
    );
    if (diffMinutes > graceMinutes) {
      lateMinutes = diffMinutes;
    }
  }

  // Guardar selfie en almacenamiento local temporal (o R2/S3 en producción) y calcular SHA-256
  const photoSha256 = sha256Buffer(input.photoBuffer);
  const uploadsDir = path.resolve(process.cwd(), "uploads", "attendance", workDate);
  await fs.mkdir(uploadsDir, { recursive: true });
  const photoKey = `attendance/${workDate}/u${employee.id}_${Date.now()}_${photoSha256.slice(
    0,
    8
  )}.jpg`;
  const diskPath = path.resolve(process.cwd(), photoKey);
  await fs.writeFile(diskPath, input.photoBuffer);

  // Hash previo para cadena de integridad
  const [prevRows] = await db.query<RowDataPacket[]>(
    "SELECT integrity_hash FROM attendance_logs ORDER BY id DESC LIMIT 1"
  );
  const previousIntegrityHash = prevRows.length > 0
    ? String(prevRows[0]!.integrity_hash)
    : "GENESIS_BLOCK_2027";

  const integrityHash = generateIntegrityHash({
    userId: employee.id,
    branchId: branch.id,
    workDate,
    checkInIso: nowServer.toISOString(),
    checkInLat: input.latitude,
    checkInLng: input.longitude,
    checkInPhotoSha256: photoSha256,
    previousIntegrityHash,
    serverSecret: getIntegrityHmacSecret(),
  });

  const [insertRes] = await db.query<ResultSetHeader>(
    `INSERT INTO attendance_logs
      (user_id, branch_id, schedule_id, work_date,
       check_in_at, check_in_lat, check_in_lng, check_in_distance_meters, check_in_is_within_geofence,
       check_in_photo_key, check_in_photo_sha256, check_in_device_info,
       late_minutes, integrity_hash, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
    [
      employee.id,
      branch.id,
      scheduleId,
      workDate,
      checkInSql,
      input.latitude,
      input.longitude,
      distanceMeters,
      withinGeofence ? 1 : 0,
      photoKey,
      photoSha256,
      input.deviceInfo ?? null,
      lateMinutes,
      integrityHash,
    ]
  );

  return {
    attendanceLogId: insertRes.insertId,
    employeeName: employee.fullName,
    branchName: branch.name,
    serverTime: checkInSql,
    workDate,
    distanceMeters,
    withinGeofence,
    lateMinutes,
    integrityHash,
  };
}


