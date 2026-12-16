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
  employeeId: number;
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
  workMinutes: number | null;
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
  overtimeMinutes: number | null;
  integrityHash: string;
  hasPhoto: boolean;
};

export type ScheduledShiftRecord = {
  employeeId: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  status: "MISSING" | "PENDING" | "UPCOMING";
};

export class AttendanceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttendanceValidationError";
  }
}

const attendanceRecordSelect = `SELECT al.id,
       u.id AS employee_id,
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
       CASE WHEN al.check_out_at IS NULL THEN NULL
            ELSE GREATEST(TIMESTAMPDIFF(MINUTE, al.check_in_at, al.check_out_at), 0)
       END AS work_minutes,
       DATE_FORMAT(COALESCE(al.scheduled_start_snapshot, es.scheduled_start), '%H:%i') AS scheduled_start_time,
       DATE_FORMAT(COALESCE(al.scheduled_end_snapshot, es.scheduled_end), '%H:%i') AS scheduled_end_time,
       CASE
         WHEN al.check_out_at IS NULL OR COALESCE(al.scheduled_end_snapshot, es.scheduled_end) IS NULL THEN NULL
         ELSE GREATEST(TIMESTAMPDIFF(MINUTE, COALESCE(al.scheduled_end_snapshot, es.scheduled_end), al.check_out_at), 0)
       END AS overtime_minutes,
       al.integrity_hash,
       al.check_in_photo_key`;

const attendanceRecordJoins = `FROM attendance_logs al
     INNER JOIN users u ON u.id = al.user_id
     INNER JOIN branches b ON b.id = al.branch_id
     LEFT JOIN employee_schedules es ON es.id = al.schedule_id`;

function mapAttendanceRecord(row: RowDataPacket): AttendanceRecord {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id),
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
    workMinutes: row.work_minutes === null ? null : Number(row.work_minutes),
    scheduledStartTime: row.scheduled_start_time === null ? null : String(row.scheduled_start_time),
    scheduledEndTime: row.scheduled_end_time === null ? null : String(row.scheduled_end_time),
    overtimeMinutes: row.overtime_minutes === null ? null : Number(row.overtime_minutes),
    integrityHash: String(row.integrity_hash),
    hasPhoto: typeof row.check_in_photo_key === "string" && row.check_in_photo_key.length > 0,
  };
}

export async function listAttendanceRecords(workDate: string): Promise<AttendanceRecord[]> {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `${attendanceRecordSelect}
     ${attendanceRecordJoins}
     WHERE al.work_date = ? AND u.role = 'EMPLOYEE'
     ORDER BY al.check_in_at DESC, al.id DESC`,
    [workDate]
  );
  return rows.map(mapAttendanceRecord);
}

export async function listWeeklyAttendanceRecords(
  weekStart: string,
  employeeId: number | null
): Promise<AttendanceRecord[]> {
  const employeeFilter = employeeId === null ? "" : " AND u.id = ?";
  const parameters = employeeId === null ? [weekStart, weekStart] : [weekStart, weekStart, employeeId];
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `${attendanceRecordSelect}
     ${attendanceRecordJoins}
     WHERE al.work_date >= ?
       AND al.work_date < DATE_ADD(?, INTERVAL 7 DAY)
       AND u.role = 'EMPLOYEE'${employeeFilter}
     ORDER BY u.full_name, al.work_date, al.check_in_at, al.id`,
    parameters
  );
  return rows.map(mapAttendanceRecord);
}

export async function listWeeklyScheduledShifts(
  weekStart: string,
  employeeId: number | null,
  attendanceRecords: AttendanceRecord[]
): Promise<ScheduledShiftRecord[]> {
  const weekEnd = new Date(`${weekStart}T00:00:00Z`);
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
  const weekEndDate = weekEnd.toISOString().slice(0, 10);
  const employeeFilter = employeeId === null ? "" : " AND u.id = ?";
  const parameters = employeeId === null
    ? [weekEndDate, weekStart]
    : [weekEndDate, weekStart, employeeId];
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT ews.user_id,
            u.full_name AS employee_name,
            u.employee_code,
            u.email,
            b.name AS branch_name,
            b.timezone,
            ews.day_of_week,
            DATE_FORMAT(ews.scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(ews.scheduled_end, '%H:%i') AS scheduled_end,
            DATE_FORMAT(ews.valid_from, '%Y-%m-%d') AS valid_from,
            DATE_FORMAT(ews.valid_to, '%Y-%m-%d') AS valid_to
     FROM employee_weekly_schedules ews
     INNER JOIN users u ON u.id = ews.user_id
     INNER JOIN branches b ON b.id = ews.branch_id
     WHERE ews.valid_from <= ?
       AND (ews.valid_to IS NULL OR ews.valid_to >= ?)
       AND u.role = 'EMPLOYEE'${employeeFilter}
     ORDER BY u.full_name, ews.day_of_week, ews.valid_from DESC`,
    parameters
  );

  const recordedWorkdays = new Set(
    attendanceRecords.map((record) => `${record.employeeId}:${record.workDate}`)
  );
  const now = new Date();
  const scheduledShifts: ScheduledShiftRecord[] = [];
  for (const row of rows) {
    const employeeIdForRow = Number(row.user_id);
    const validFrom = String(row.valid_from);
    const validTo = row.valid_to === null ? null : String(row.valid_to);
    const timeZone = String(row.timezone);
    const todayInBranch = formatDateInTimeZone(now, timeZone);
    const currentDateTimeInBranch = formatDateTimeInTimeZone(now, timeZone);
    for (let offset = 0; offset < 7; offset += 1) {
      const date = new Date(`${weekStart}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      const workDate = date.toISOString().slice(0, 10);
      const dayOfWeek = ((date.getUTCDay() + 6) % 7) + 1;
      if (
        dayOfWeek !== Number(row.day_of_week)
        || workDate < validFrom
        || (validTo !== null && workDate > validTo)
        || recordedWorkdays.has(`${employeeIdForRow}:${workDate}`)
      ) {
        continue;
      }

      const scheduledStartTime = String(row.scheduled_start);
      const scheduledEndTime = String(row.scheduled_end);
      const scheduledEndDate = scheduledEndTime <= scheduledStartTime
        ? (() => {
            const nextDate = new Date(`${workDate}T00:00:00Z`);
            nextDate.setUTCDate(nextDate.getUTCDate() + 1);
            return nextDate.toISOString().slice(0, 10);
          })()
        : workDate;
      const scheduledEndDateTime = `${scheduledEndDate} ${scheduledEndTime}:00`;
      const status: ScheduledShiftRecord["status"] = scheduledEndDateTime < currentDateTimeInBranch
        ? "MISSING"
        : workDate <= todayInBranch
          ? "PENDING"
          : "UPCOMING";
      scheduledShifts.push({
        employeeId: employeeIdForRow,
        workDate,
        employeeName: String(row.employee_name),
        employeeCode: String(row.employee_code),
        email: String(row.email ?? ""),
        branchName: String(row.branch_name),
        scheduledStartTime,
        scheduledEndTime,
        status,
      });
    }
  }
  return scheduledShifts;
}

export async function listEmployeeAttendanceHistory(
  employeeId: number,
  page: number,
  pageSize: number
): Promise<{ records: AttendanceRecord[]; total: number; openCount: number }> {
  const db = getDbPool();
  const [countRows] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN al.check_out_at IS NULL THEN 1 ELSE 0 END), 0) AS open_count
     FROM attendance_logs al
     INNER JOIN users u ON u.id = al.user_id
     WHERE al.user_id = ? AND u.role = 'EMPLOYEE'`,
    [employeeId]
  );
  const [rows] = await db.query<RowDataPacket[]>(
    `${attendanceRecordSelect}
     ${attendanceRecordJoins}
     WHERE al.user_id = ? AND u.role = 'EMPLOYEE'
     ORDER BY al.work_date DESC, al.check_in_at DESC, al.id DESC
     LIMIT ? OFFSET ?`,
    [employeeId, pageSize, (page - 1) * pageSize]
  );
  const counts = countRows[0]!;
  return {
    records: rows.map(mapAttendanceRecord),
    total: Number(counts.total),
    openCount: Number(counts.open_count),
  };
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
  scheduledStart: string | null;
  scheduledEnd: string | null;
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
    `SELECT es.id, es.scheduled_start, es.scheduled_end, st.grace_period_minutes
     FROM employee_schedules es
     LEFT JOIN shift_templates st ON es.shift_template_id = st.id
     WHERE es.user_id = ? AND es.branch_id = ? AND es.work_date = ? AND es.is_day_off = FALSE
     LIMIT 1`,
    [employee.id, branch.id, workDate]
  );

  let scheduleId: number | null = null;
  let lateMinutes = 0;
  let scheduledStartSnapshot: string | null = null;
  let scheduledEndSnapshot: string | null = null;

  if (schedRows.length > 0) {
    const schedule = schedRows[0]!;
    scheduleId = Number(schedule.id);
    const graceMinutes = Number(schedule.grace_period_minutes ?? 10);
    const scheduledStartDate = interpretUtcFieldsInTimeZone(
      new Date(schedule.scheduled_start),
      branch.timezone,
    );
    const scheduledEndDate = interpretUtcFieldsInTimeZone(
      new Date(schedule.scheduled_end),
      branch.timezone,
    );
    scheduledStartSnapshot = formatDateTimeInTimeZone(scheduledStartDate, branch.timezone);
    scheduledEndSnapshot = formatDateTimeInTimeZone(scheduledEndDate, branch.timezone);
    const diffMinutes = Math.floor(
      (nowServer.getTime() - scheduledStartDate.getTime()) / 60_000
    );
    if (diffMinutes > graceMinutes) {
      lateMinutes = diffMinutes;
    }
  } else {
    const dayOfWeek = ((new Date(`${workDate}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const [weeklyScheduleRows] = await db.query<RowDataPacket[]>(
      `SELECT scheduled_start, scheduled_end, grace_period_minutes
       FROM employee_weekly_schedules
       WHERE user_id = ? AND branch_id = ? AND day_of_week = ?
         AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
       ORDER BY valid_from DESC, id DESC
       LIMIT 1`,
      [employee.id, branch.id, dayOfWeek, workDate, workDate]
    );
    if (weeklyScheduleRows.length > 0) {
      const schedule = weeklyScheduleRows[0]!;
      const startTime = String(schedule.scheduled_start);
      const endTime = String(schedule.scheduled_end);
      const scheduledStartFields = new Date(`${workDate}T${startTime}Z`);
      const scheduledEndWorkDate = endTime <= startTime
        ? (() => {
            const date = new Date(`${workDate}T00:00:00Z`);
            date.setUTCDate(date.getUTCDate() + 1);
            return date.toISOString().slice(0, 10);
          })()
        : workDate;
      const scheduledEndFields = new Date(`${scheduledEndWorkDate}T${endTime}Z`);
      if (Number.isNaN(scheduledStartFields.getTime()) || Number.isNaN(scheduledEndFields.getTime())) {
        throw new Error("El horario semanal guardado no es válido.");
      }
      const scheduledStartDate = interpretUtcFieldsInTimeZone(scheduledStartFields, branch.timezone);
      const scheduledEndDate = interpretUtcFieldsInTimeZone(scheduledEndFields, branch.timezone);
      scheduledStartSnapshot = formatDateTimeInTimeZone(scheduledStartDate, branch.timezone);
      scheduledEndSnapshot = formatDateTimeInTimeZone(scheduledEndDate, branch.timezone);
      const diffMinutes = Math.floor(
        (nowServer.getTime() - scheduledStartDate.getTime()) / 60_000
      );
      if (diffMinutes > Number(schedule.grace_period_minutes ?? 10)) {
        lateMinutes = diffMinutes;
      }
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
    scheduledStart: scheduledStartSnapshot,
    scheduledEnd: scheduledEndSnapshot,
    previousIntegrityHash,
    serverSecret: getIntegrityHmacSecret(),
  });

  const [insertRes] = await db.query<ResultSetHeader>(
    `INSERT INTO attendance_logs
      (user_id, branch_id, schedule_id, work_date,
       check_in_at, check_in_lat, check_in_lng, check_in_distance_meters, check_in_is_within_geofence,
       check_in_photo_key, check_in_photo_sha256, check_in_device_info,
       late_minutes, scheduled_start_snapshot, scheduled_end_snapshot, integrity_hash, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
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
      scheduledStartSnapshot,
      scheduledEndSnapshot,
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

