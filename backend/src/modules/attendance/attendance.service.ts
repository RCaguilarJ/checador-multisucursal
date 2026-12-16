import fs from "node:fs/promises";
import path from "node:path";
import { createHash, createHmac } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbPool } from "../../config/database.js";
import { getIntegrityHmacSecret } from "../../config/environment.js";
import { CURRENT_PRIVACY_NOTICE_VERSION } from "../auth/auth.service.js";
import {
  formatDateInTimeZone,
  formatDateTimeInTimeZone,
  interpretUtcFieldsInTimeZone,
} from "../../utils/timezone.js";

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

export type CheckOutInput = Pick<CheckInInput, "userId" | "latitude" | "longitude">;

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

export type AttendanceRecord = {
  id: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  checkInTime: string;
  checkOutTime: string | null;
  distanceMeters: number;
  withinGeofence: boolean;
  lateMinutes: number;
  integrityHash: string;
  hasPhoto: boolean;
};

export class AttendanceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttendanceValidationError";
  }
}

export async function listAttendanceRecords(workDate: string): Promise<AttendanceRecord[]> {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT al.id,
            DATE_FORMAT(al.work_date, '%Y-%m-%d') AS work_date,
            u.full_name AS employee_name,
            u.employee_code,
            u.email,
            b.name AS branch_name,
            DATE_FORMAT(al.check_in_at, '%H:%i:%s') AS check_in_time,
            DATE_FORMAT(al.check_out_at, '%H:%i:%s') AS check_out_time,
            al.check_in_distance_meters,
            al.check_in_is_within_geofence,
            al.late_minutes,
            al.integrity_hash,
            al.check_in_photo_key
     FROM attendance_logs al
     INNER JOIN users u ON u.id = al.user_id
     INNER JOIN branches b ON b.id = al.branch_id
     WHERE al.work_date = ? AND u.role = 'EMPLOYEE'
     ORDER BY al.check_in_at DESC, al.id DESC`,
    [workDate]
  );

  return rows.map((row) => ({
    id: Number(row.id),
    workDate: String(row.work_date),
    employeeName: String(row.employee_name),
    employeeCode: String(row.employee_code),
    email: String(row.email ?? ""),
    branchName: String(row.branch_name),
    checkInTime: String(row.check_in_time),
    checkOutTime: row.check_out_time === null ? null : String(row.check_out_time),
    distanceMeters: Number(row.check_in_distance_meters),
    withinGeofence: Boolean(row.check_in_is_within_geofence),
    lateMinutes: Number(row.late_minutes ?? 0),
    integrityHash: String(row.integrity_hash),
    hasPhoto: typeof row.check_in_photo_key === "string" && row.check_in_photo_key.length > 0,
  }));
}

export async function resolveAttendancePhotoPath(attendanceLogId: number): Promise<string | null> {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT check_in_photo_key
     FROM attendance_logs
     WHERE id = ?
     LIMIT 1`,
    [attendanceLogId]
  );
  if (rows.length === 0) {
    return null;
  }

  const photoKey = rows[0]!.check_in_photo_key;
  if (typeof photoKey !== "string") return null;
  if (!/^attendance\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9_.-]+$/.test(photoKey)) {
    throw new Error("La ruta de la fotografía guardada no es válida.");
  }

  const uploadsDirectory = path.resolve(process.cwd(), "uploads");
  const photoPath = path.resolve(uploadsDirectory, ...photoKey.split("/"));
  if (!photoPath.startsWith(`${uploadsDirectory}${path.sep}`)) {
    throw new Error("La ruta de la fotografía guardada no es válida.");
  }
  return photoPath;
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

async function resolveEmployee(
  input: Pick<CheckInInput, "userId">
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
    `SELECT id, name, latitude, longitude, geofence_radius_meters, timezone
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
    timezone: String(branchRow.timezone),
  };

  const { distanceMeters, withinGeofence } = isWithinGeofence(
    { latitude: input.latitude, longitude: input.longitude },
    { latitude: branch.latitude, longitude: branch.longitude },
    branch.geofenceRadiusMeters
  );

  if (!withinGeofence) {
    throw new AttendanceValidationError(
      `El GPS te ubica a ${distanceMeters.toFixed(1)} m de «${branch.name}» y el radio permitido es de ${branch.geofenceRadiusMeters} m. Activa la ubicación precisa y vuelve a intentar dentro de la sucursal.`
    );
  }

  if (employee.role === "EMPLOYEE" && employee.branchId !== branch.id) {
    throw new Error("Solo puedes registrar la asistencia en tu centro de trabajo asignado.");
  }

  const workDate = formatDateInTimeZone(nowServer, branch.timezone);
  const checkInSql = formatDateTimeInTimeZone(nowServer, branch.timezone);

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
    const scheduledStartDate = interpretUtcFieldsInTimeZone(
      new Date(schedule.scheduled_start),
      branch.timezone,
    );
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
  const photoFileName = `u${employee.id}_${Date.now()}_${photoSha256.slice(0, 8)}.jpg`;
  const photoKey = `attendance/${workDate}/${photoFileName}`;
  const diskPath = path.join(uploadsDir, photoFileName);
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

export async function processCheckOut(
  input: CheckOutInput
): Promise<Omit<CheckInResult, "integrityHash">> {
  const db = getDbPool();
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

  const [openRows] = await db.query<RowDataPacket[]>(
    `SELECT id, branch_id, work_date, late_minutes
     FROM attendance_logs
     WHERE user_id = ? AND check_out_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [employee.id]
  );
  if (openRows.length === 0) {
    throw new Error("No hay una entrada abierta para registrar la salida.");
  }

  const attendance = openRows[0]!;
  const branchId = Number(attendance.branch_id);
  if (employee.role === "EMPLOYEE" && employee.branchId !== branchId) {
    throw new Error("Solo puedes registrar la salida en tu centro de trabajo asignado.");
  }

  const [branchRows] = await db.query<RowDataPacket[]>(
    `SELECT id, name, latitude, longitude, geofence_radius_meters, timezone
     FROM branches
     WHERE id = ?
     LIMIT 1`,
    [branchId]
  );
  if (branchRows.length === 0) {
    throw new Error("No se encontró la sucursal de la entrada abierta.");
  }

  const branchRow = branchRows[0]!;
  const branch = {
    id: Number(branchRow.id),
    name: String(branchRow.name),
    latitude: Number(branchRow.latitude),
    longitude: Number(branchRow.longitude),
    geofenceRadiusMeters: Number(branchRow.geofence_radius_meters),
    timezone: String(branchRow.timezone),
  };
  const { distanceMeters, withinGeofence } = isWithinGeofence(
    { latitude: input.latitude, longitude: input.longitude },
    { latitude: branch.latitude, longitude: branch.longitude },
    branch.geofenceRadiusMeters
  );
  if (!withinGeofence) {
    throw new AttendanceValidationError(
      `El GPS te ubica a ${distanceMeters.toFixed(1)} m de «${branch.name}» y el radio permitido es de ${branch.geofenceRadiusMeters} m. Activa la ubicación precisa y vuelve a intentar dentro de la sucursal.`
    );
  }

  const workDate = attendance.work_date instanceof Date
    ? attendance.work_date.toISOString().slice(0, 10)
    : String(attendance.work_date).slice(0, 10);
  const checkOutSql = formatDateTimeInTimeZone(new Date(), branch.timezone);
  const [updateResult] = await db.query<ResultSetHeader>(
    `UPDATE attendance_logs
     SET check_out_at = ?, status = 'CLOSED'
     WHERE id = ? AND check_out_at IS NULL`,
    [checkOutSql, Number(attendance.id)]
  );
  if (updateResult.affectedRows !== 1) {
    throw new Error("La entrada ya fue cerrada; actualiza la pantalla antes de volver a intentarlo.");
  }

  return {
    attendanceLogId: Number(attendance.id),
    employeeName: employee.fullName,
    branchName: branch.name,
    serverTime: checkOutSql,
    workDate,
    distanceMeters,
    withinGeofence,
    lateMinutes: Number(attendance.late_minutes ?? 0),
  };
}

