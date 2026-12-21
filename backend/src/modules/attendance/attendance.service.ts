import fs from "node:fs/promises";
import path from "node:path";
import { createHash, createHmac } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbPool } from "../../config/database.js";
import { getAttendanceUploadsDirectory, getIntegrityHmacSecret } from "../../config/environment.js";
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

export type CheckOutInput = Pick<CheckInInput, "userId" | "latitude" | "longitude" | "photoBuffer" | "deviceInfo">;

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
  branchId: number;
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
  gracePeriodMinutes: number | null;
  workMinutes: number | null;
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
  overtimeMinutes: number | null;
  integrityHash: string;
  hasCheckInPhoto: boolean;
  hasCheckOutPhoto: boolean;
};

export type ScheduledShiftRecord = {
  employeeId: number;
  branchId: number;
  shiftName: string;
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
       al.branch_id,
       DATE_FORMAT(al.work_date, '%Y-%m-%d') AS work_date,
       COALESCE(al.employee_name_snapshot, u.full_name) AS employee_name,
       COALESCE(al.employee_code_snapshot, u.employee_code) AS employee_code,
       COALESCE(al.employee_email_snapshot, u.email, '') AS email,
       b.name AS branch_name,
       DATE_FORMAT(al.check_in_at, '%H:%i:%s') AS check_in_time,
       DATE_FORMAT(al.check_out_at, '%H:%i:%s') AS check_out_time,
       al.check_in_distance_meters,
       al.check_in_is_within_geofence,
       al.late_minutes,
       al.grace_period_snapshot,
       CASE WHEN al.check_out_at IS NULL THEN NULL
            ELSE GREATEST(TIMESTAMPDIFF(MINUTE, al.check_in_at, al.check_out_at), 0)
       END AS work_minutes,
       DATE_FORMAT(COALESCE(al.scheduled_start_snapshot, es.scheduled_start), '%H:%i') AS scheduled_start_time,
       DATE_FORMAT(COALESCE(al.scheduled_end_snapshot, es.scheduled_end), '%H:%i') AS scheduled_end_time,
       CASE
         WHEN al.check_out_at IS NULL OR COALESCE(al.scheduled_end_snapshot, es.scheduled_end) IS NULL THEN NULL
         ELSE GREATEST(TIMESTAMPDIFF(MINUTE, COALESCE(al.scheduled_end_snapshot, es.scheduled_end), al.check_out_at), 0)
       END AS overtime_minutes,
       DATE_FORMAT(al.check_out_at, '%Y-%m-%d %H:%i:%s') AS check_out_datetime,
       DATE_FORMAT(COALESCE(al.scheduled_end_snapshot, es.scheduled_end), '%Y-%m-%d %H:%i:%s') AS scheduled_end_datetime,
       al.integrity_hash,
       al.check_in_photo_key,
       al.check_out_photo_key`;

const attendanceRecordJoins = `FROM attendance_logs al
     INNER JOIN users u ON u.id = al.user_id
     INNER JOIN branches b ON b.id = al.branch_id
     LEFT JOIN employee_schedules es ON es.id = al.schedule_id`;

function parseLocalDatabaseDateTime(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(
      value.getUTCFullYear(),
      value.getUTCMonth(),
      value.getUTCDate(),
      value.getUTCHours(),
      value.getUTCMinutes(),
      value.getUTCSeconds(),
    ));
  }
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const parsed = new Date(Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  ));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function calculateOvertimeMinutes(checkOutValue: unknown, scheduledEndValue: unknown): number | null {
  if (checkOutValue === null || typeof checkOutValue === "undefined") return null;
  const checkOut = parseLocalDatabaseDateTime(checkOutValue);
  const scheduledEnd = parseLocalDatabaseDateTime(scheduledEndValue);
  if (!checkOut || !scheduledEnd) return null;
  return Math.max(0, Math.floor((checkOut.getTime() - scheduledEnd.getTime()) / 60_000));
}

export function calculateLateMinutes(
  checkInTime: Date,
  scheduledStartTime: Date,
  gracePeriodMinutes: number,
): number {
  const elapsedMinutes = Math.floor((checkInTime.getTime() - scheduledStartTime.getTime()) / 60_000);
  return elapsedMinutes > gracePeriodMinutes
    ? elapsedMinutes - gracePeriodMinutes
    : 0;
}

export function selectScheduledShift<T extends { startAt: Date; endAt: Date }>(
  candidates: T[],
  now: Date,
): T | undefined {
  const active = candidates
    .filter((candidate) => candidate.startAt <= now && now <= candidate.endAt)
    .sort((a, b) => a.endAt.getTime() - b.endAt.getTime());
  const upcoming = candidates
    .filter((candidate) => candidate.startAt > now)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const previous = candidates
    .filter((candidate) => candidate.endAt < now)
    .sort((a, b) => b.endAt.getTime() - a.endAt.getTime());
  return active[0] ?? upcoming[0] ?? previous[0];
}

function mapAttendanceRecord(row: RowDataPacket): AttendanceRecord {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id),
    branchId: Number(row.branch_id),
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
    gracePeriodMinutes: row.grace_period_snapshot === null || row.grace_period_snapshot === undefined
      ? null
      : Number(row.grace_period_snapshot),
    workMinutes: row.work_minutes === null ? null : Number(row.work_minutes),
    scheduledStartTime: row.scheduled_start_time === null ? null : String(row.scheduled_start_time),
    scheduledEndTime: row.scheduled_end_time === null ? null : String(row.scheduled_end_time),
    overtimeMinutes: calculateOvertimeMinutes(row.check_out_datetime, row.scheduled_end_datetime),
    integrityHash: String(row.integrity_hash),
    hasCheckInPhoto: typeof row.check_in_photo_key === "string" && row.check_in_photo_key.length > 0,
    hasCheckOutPhoto: typeof row.check_out_photo_key === "string" && row.check_out_photo_key.length > 0,
  };
}

export async function listAttendanceRecords(workDate: string, branchId?: number): Promise<AttendanceRecord[]> {
  const branchFilter = branchId === undefined ? "" : " AND al.branch_id = ?";
  const parameters = branchId === undefined ? [workDate] : [workDate, branchId];
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `${attendanceRecordSelect}
     ${attendanceRecordJoins}
     WHERE al.work_date = ? AND u.role = 'EMPLOYEE'${branchFilter}
     ORDER BY al.check_in_at DESC, al.id DESC`,
    parameters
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
    `SELECT ews.id,
            ews.user_id AS employee_id,
            ews.branch_id,
            u.full_name AS employee_name,
            u.employee_code,
            u.email,
            b.name AS branch_name,
            b.timezone,
            ews.day_of_week,
            ews.shift_name,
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

  const recordedShifts = new Set(
    attendanceRecords
      .filter((record) => record.scheduledStartTime)
      .map((record) => `${record.employeeId}:${record.branchId}:${record.workDate}:${record.scheduledStartTime}`)
  );
  const [dateRows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT es.user_id AS employee_id,
            es.branch_id,
            COALESCE(es.employee_name_snapshot, u.full_name) AS employee_name,
            COALESCE(es.employee_code_snapshot, u.employee_code) AS employee_code,
            COALESCE(es.employee_email_snapshot, u.email, '') AS email,
            b.name AS branch_name,
            b.timezone,
            DATE_FORMAT(es.work_date, '%Y-%m-%d') AS work_date,
            COALESCE(st.name, 'Turno extraordinario') AS shift_name,
            DATE_FORMAT(es.scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(es.scheduled_end, '%H:%i') AS scheduled_end
     FROM employee_schedules es
     INNER JOIN users u ON u.id = es.user_id
     INNER JOIN branches b ON b.id = es.branch_id
     LEFT JOIN shift_templates st ON st.id = es.shift_template_id
     WHERE es.work_date BETWEEN ? AND ?
       AND es.is_day_off = FALSE
       AND u.role = 'EMPLOYEE'${employeeFilter}
     ORDER BY es.work_date, es.scheduled_start`,
    employeeId === null
      ? [weekStart, weekEndDate]
      : [weekStart, weekEndDate, employeeId]
  );
  const now = new Date();
  const scheduledShifts: ScheduledShiftRecord[] = [];
  const scheduledShiftKeys = new Set<string>();
  const addScheduledShift = (
    row: RowDataPacket,
    workDate: string,
    scheduledStartTime: string,
    scheduledEndTime: string,
  ) => {
    const employeeIdForRow = Number(row.employee_id);
    const branchId = Number(row.branch_id);
    const shiftKey = `${employeeIdForRow}:${branchId}:${workDate}:${scheduledStartTime}`;
    if (recordedShifts.has(shiftKey) || scheduledShiftKeys.has(shiftKey)) return;
    scheduledShiftKeys.add(shiftKey);

    const timeZone = String(row.timezone);
    const todayInBranch = formatDateInTimeZone(now, timeZone);
    const currentDateTimeInBranch = formatDateTimeInTimeZone(now, timeZone);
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
      branchId,
      shiftName: String(row.shift_name),
      workDate,
      employeeName: String(row.employee_name),
      employeeCode: String(row.employee_code),
      email: String(row.email ?? ""),
      branchName: String(row.branch_name),
      scheduledStartTime,
      scheduledEndTime,
      status,
    });
  };

  for (const row of dateRows) {
    addScheduledShift(
      row,
      String(row.work_date),
      String(row.scheduled_start),
      String(row.scheduled_end),
    );
  }

  for (const row of rows) {
    const validFrom = String(row.valid_from);
    const validTo = row.valid_to === null ? null : String(row.valid_to);
    for (let offset = 0; offset < 7; offset += 1) {
      const date = new Date(`${weekStart}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      const workDate = date.toISOString().slice(0, 10);
      const dayOfWeek = ((date.getUTCDay() + 6) % 7) + 1;
      if (
        dayOfWeek !== Number(row.day_of_week)
        || workDate < validFrom
        || (validTo !== null && workDate > validTo)
      ) {
        continue;
      }

      addScheduledShift(
        row,
        workDate,
        String(row.scheduled_start),
        String(row.scheduled_end),
      );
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

export type AttendanceCorrectionInput = {
  checkInAt?: string;
  checkOutAt?: string | null;
  reason: string;
};

function parseLocalDateTime(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new AttendanceValidationError("La fecha y hora deben tener un formato válido.");
  }
  const parsed = new Date(`${value}:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 16) !== value) {
    throw new AttendanceValidationError("La fecha y hora no existen en el calendario.");
  }
  return value.replace("T", " ") + ":00";
}

function formatDatabaseDateTime(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 19).replace("T", " ")
    : String(value).slice(0, 19);
}

export async function correctAttendanceLog(
  attendanceLogId: number,
  actorUserId: number,
  input: AttendanceCorrectionInput
): Promise<void> {
  const reason = input.reason.trim();
  if (reason.length < 8 || reason.length > 1000) {
    throw new AttendanceValidationError("Escribe un motivo de corrección de entre 8 y 1000 caracteres.");
  }
  if (input.checkInAt === undefined && input.checkOutAt === undefined) {
    throw new AttendanceValidationError("Indica qué hora necesitas corregir.");
  }

  const db = getDbPool();
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT check_in_at, check_out_at, scheduled_start_snapshot, grace_period_snapshot, late_minutes
       FROM attendance_logs
       WHERE id = ?
       FOR UPDATE`,
      [attendanceLogId]
    );
    if (!rows[0]) throw new AttendanceValidationError("El registro de asistencia no existe.");

    const before = {
      checkInAt: formatDatabaseDateTime(rows[0].check_in_at),
      checkOutAt: rows[0].check_out_at === null ? null : formatDatabaseDateTime(rows[0].check_out_at),
      lateMinutes: Number(rows[0].late_minutes ?? 0),
    };
    const after = {
      checkInAt: input.checkInAt === undefined ? before.checkInAt : parseLocalDateTime(input.checkInAt),
      checkOutAt: input.checkOutAt === undefined
        ? before.checkOutAt
        : input.checkOutAt === null || input.checkOutAt === ""
          ? null
          : parseLocalDateTime(input.checkOutAt),
    };
    const scheduledStartSnapshot = parseLocalDatabaseDateTime(rows[0].scheduled_start_snapshot);
    const gracePeriodSnapshot = rows[0].grace_period_snapshot === null
      ? null
      : Number(rows[0].grace_period_snapshot);
    let afterLateMinutes = Number(rows[0].late_minutes ?? 0);
    if (input.checkInAt !== undefined && scheduledStartSnapshot && gracePeriodSnapshot !== null) {
      const correctedCheckIn = parseLocalDatabaseDateTime(after.checkInAt);
      if (!correctedCheckIn) throw new Error("La fecha de entrada corregida no es válida.");
      afterLateMinutes = calculateLateMinutes(
        correctedCheckIn,
        scheduledStartSnapshot,
        gracePeriodSnapshot,
      );
    }
    const afterWithLateMinutes = { ...after, lateMinutes: afterLateMinutes };

    if (after.checkOutAt !== null && after.checkOutAt <= after.checkInAt) {
      throw new AttendanceValidationError("La hora de salida debe ser posterior a la hora de entrada.");
    }

    const [previousRows] = await connection.query<RowDataPacket[]>(
      `SELECT audit_hash
       FROM attendance_audit_logs
       WHERE attendance_log_id = ?
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [attendanceLogId]
    );
    const previousHash = previousRows[0] ? String(previousRows[0].audit_hash) : "GENESIS_AUDIT";
    const auditPayload = {
      attendanceLogId,
      actorUserId,
      reason,
      before,
      after: afterWithLateMinutes,
      previousHash,
    };
    const auditHash = createHmac("sha256", getIntegrityHmacSecret())
      .update(JSON.stringify(auditPayload))
      .digest("hex");

    await connection.execute(
      `UPDATE attendance_logs
       SET check_in_at = ?, check_out_at = ?, status = ?, late_minutes = ?
       WHERE id = ?`,
      [after.checkInAt, after.checkOutAt, after.checkOutAt === null ? "OPEN" : "CLOSED", afterLateMinutes, attendanceLogId]
    );
    await connection.execute(
      `INSERT INTO attendance_audit_logs
        (attendance_log_id, actor_user_id, reason, before_values, after_values, previous_hash, audit_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        attendanceLogId,
        actorUserId,
        reason,
        JSON.stringify(before),
        JSON.stringify(afterWithLateMinutes),
        previousHash,
        auditHash,
      ]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function listAttendanceAuditHistory(attendanceLogId: number): Promise<Array<{
  actorName: string;
  reason: string;
  before: unknown;
  after: unknown;
  previousHash: string;
  auditHash: string;
  createdAt: string;
}>> {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT u.full_name AS actor_name, aal.reason, aal.before_values, aal.after_values,
            aal.previous_hash, aal.audit_hash,
            DATE_FORMAT(aal.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
     FROM attendance_audit_logs aal
     INNER JOIN users u ON u.id = aal.actor_user_id
     WHERE aal.attendance_log_id = ?
     ORDER BY aal.id DESC
     LIMIT 100`,
    [attendanceLogId]
  );
  return rows.map((row) => ({
    actorName: String(row.actor_name),
    reason: String(row.reason),
    before: typeof row.before_values === "string" ? JSON.parse(row.before_values) : row.before_values,
    after: typeof row.after_values === "string" ? JSON.parse(row.after_values) : row.after_values,
    previousHash: String(row.previous_hash),
    auditHash: String(row.audit_hash),
    createdAt: String(row.created_at),
  }));
}

export async function listEligibleBranches(userId: number): Promise<Array<{
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
}>> {
  const db = getDbPool();
  const now = new Date();
  const utcDate = now.toISOString().slice(0, 10);
  const dateRangeStart = new Date(`${utcDate}T00:00:00Z`);
  dateRangeStart.setUTCDate(dateRangeStart.getUTCDate() - 1);
  const dateRangeEnd = new Date(`${utcDate}T00:00:00Z`);
  dateRangeEnd.setUTCDate(dateRangeEnd.getUTCDate() + 1);
  const dateFrom = dateRangeStart.toISOString().slice(0, 10);
  const dateTo = dateRangeEnd.toISOString().slice(0, 10);

  const [weeklyRows] = await db.query<RowDataPacket[]>(
    `SELECT b.id, b.name, b.latitude, b.longitude,
            b.geofence_radius_meters, b.timezone, ews.day_of_week,
            ews.scheduled_start, ews.scheduled_end,
            DATE_FORMAT(ews.valid_from, '%Y-%m-%d') AS valid_from,
            DATE_FORMAT(ews.valid_to, '%Y-%m-%d') AS valid_to
     FROM employee_weekly_schedules ews
     INNER JOIN branches b ON b.id = ews.branch_id
     WHERE ews.user_id = ? AND b.is_active = TRUE
       AND ews.valid_from <= ? AND (ews.valid_to IS NULL OR ews.valid_to >= ?)
     ORDER BY ews.scheduled_start, b.name`,
    [userId, dateTo, dateFrom]
  );

  type ScheduledBranchCandidate = {
    branch: {
      id: number;
      name: string;
      latitude: number;
      longitude: number;
      geofenceRadiusMeters: number;
    };
    startAt: Date;
    endAt: Date;
  };
  const weeklyCandidates: ScheduledBranchCandidate[] = [];
  for (const row of weeklyRows) {
    const localDate = formatDateInTimeZone(now, String(row.timezone));
    const dayOfWeek = ((new Date(`${localDate}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (
      Number(row.day_of_week) !== dayOfWeek
      || localDate < String(row.valid_from)
      || (row.valid_to !== null && localDate > String(row.valid_to))
    ) continue;

    const startTime = String(row.scheduled_start);
    const endTime = String(row.scheduled_end);
    const startFields = new Date(`${localDate}T${startTime}Z`);
    const endDate = endTime <= startTime
      ? (() => {
          const date = new Date(`${localDate}T00:00:00Z`);
          date.setUTCDate(date.getUTCDate() + 1);
          return date.toISOString().slice(0, 10);
        })()
      : localDate;
    const endFields = new Date(`${endDate}T${endTime}Z`);
    if (Number.isNaN(startFields.getTime()) || Number.isNaN(endFields.getTime())) {
      throw new Error("El horario semanal guardado no es válido.");
    }
    weeklyCandidates.push({
      branch: {
        id: Number(row.id),
        name: String(row.name),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        geofenceRadiusMeters: Number(row.geofence_radius_meters),
      },
      startAt: interpretUtcFieldsInTimeZone(startFields, String(row.timezone)),
      endAt: interpretUtcFieldsInTimeZone(endFields, String(row.timezone)),
    });
  }

  const [dailyRows] = await db.query<RowDataPacket[]>(
    `SELECT DISTINCT b.id, b.name, b.latitude, b.longitude,
            b.geofence_radius_meters, b.timezone,
            DATE_FORMAT(es.work_date, '%Y-%m-%d') AS work_date,
            DATE_FORMAT(es.scheduled_start, '%Y-%m-%d %H:%i:%s') AS scheduled_start,
            DATE_FORMAT(es.scheduled_end, '%Y-%m-%d %H:%i:%s') AS scheduled_end
     FROM employee_schedules es
     INNER JOIN branches b ON b.id = es.branch_id
     WHERE es.user_id = ? AND es.work_date BETWEEN ? AND ?
       AND es.is_day_off = FALSE AND b.is_active = TRUE`,
    [userId, dateFrom, dateTo]
  );
  const dailyCandidates: ScheduledBranchCandidate[] = [];
  for (const row of dailyRows) {
    if (formatDateInTimeZone(now, String(row.timezone)) !== String(row.work_date)) continue;
    const startFields = parseLocalDatabaseDateTime(row.scheduled_start);
    const endFields = parseLocalDatabaseDateTime(row.scheduled_end);
    if (!startFields || !endFields) {
      throw new Error("El horario diario guardado no es válido.");
    }
    dailyCandidates.push({
      branch: {
        id: Number(row.id),
        name: String(row.name),
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        geofenceRadiusMeters: Number(row.geofence_radius_meters),
      },
      startAt: interpretUtcFieldsInTimeZone(startFields, String(row.timezone)),
      endAt: interpretUtcFieldsInTimeZone(endFields, String(row.timezone)),
    });
  }

  const [openRows] = await db.query<RowDataPacket[]>(
    `SELECT b.id, b.name, b.latitude, b.longitude, b.geofence_radius_meters
     FROM attendance_logs al
     INNER JOIN branches b ON b.id = al.branch_id
     WHERE al.user_id = ? AND al.check_out_at IS NULL
     ORDER BY al.id DESC
     LIMIT 1`,
    [userId]
  );
  if (openRows[0]) {
    const row = openRows[0];
    return [{
      id: Number(row.id),
      name: String(row.name),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      geofenceRadiusMeters: Number(row.geofence_radius_meters),
    }];
  }

  const candidates = [...dailyCandidates, ...weeklyCandidates];
  const selected = selectScheduledShift(candidates, now);
  return selected ? [selected.branch] : [];
}

export async function resolveAttendancePhotoPath(
  attendanceLogId: number,
  photoType: "check-in" | "check-out" = "check-in"
): Promise<string | null> {
  const photoColumn = photoType === "check-in" ? "check_in_photo_key" : "check_out_photo_key";
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT ${photoColumn} AS photo_key
     FROM attendance_logs
     WHERE id = ?
     LIMIT 1`,
    [attendanceLogId]
  );
  if (rows.length === 0) {
    return null;
  }

  const photoKey = rows[0]!.photo_key;
  if (typeof photoKey !== "string") return null;
  if (!/^attendance\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9_.-]+$/.test(photoKey)) {
    throw new Error("La ruta de la fotografía guardada no es válida.");
  }

  const uploadsDirectory = getAttendanceUploadsDirectory();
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
  employeeName: string;
  employeeCode: string;
  employeeEmail: string;
  gracePeriodMinutes: number | null;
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
): Promise<{
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  privacyAccepted: boolean;
  role: string;
  branchId: number | null;
}> {
  const db = getDbPool();

  if (input.userId > 0) {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, employee_code, full_name, email, privacy_notice_accepted_at, privacy_notice_version, role, branch_id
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
      employeeCode: String(user.employee_code),
      fullName: String(user.full_name),
      email: String(user.email ?? ""),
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

  if (
    employee.role === "EMPLOYEE"
    && !(await listEligibleBranches(employee.id)).some((branch) => branch.id === input.branchId)
  ) {
    throw new AttendanceValidationError(
      "No tienes asignado un turno para fichar en esta sucursal hoy. Actualiza la pantalla o contacta a Administración."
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

  const workDate = formatDateInTimeZone(nowServer, branch.timezone);
  const checkInSql = formatDateTimeInTimeZone(nowServer, branch.timezone);

  // Evita doble registro de entrada pendiente el mismo día
  const [openRows] = await db.query<RowDataPacket[]>(
    `SELECT id FROM attendance_logs
     WHERE user_id = ? AND check_out_at IS NULL
     LIMIT 1`,
    [employee.id]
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
     ORDER BY es.scheduled_start`,
    [employee.id, branch.id, workDate]
  );

  let scheduleId: number | null = null;
  let lateMinutes = 0;
  let gracePeriodSnapshot: number | null = null;
  let scheduledStartSnapshot: string | null = null;
  let scheduledEndSnapshot: string | null = null;

  const scheduleCandidates: Array<{
    scheduleId: number | null;
    gracePeriodMinutes: unknown;
    startAt: Date;
    endAt: Date;
  }> = [];
  for (const schedule of schedRows) {
    const startFields = parseLocalDatabaseDateTime(schedule.scheduled_start);
    const endFields = parseLocalDatabaseDateTime(schedule.scheduled_end);
    if (!startFields || !endFields) {
      throw new Error("El horario diario guardado no es válido.");
    }
    scheduleCandidates.push({
      scheduleId: Number(schedule.id),
      gracePeriodMinutes: schedule.grace_period_minutes,
      startAt: interpretUtcFieldsInTimeZone(startFields, branch.timezone),
      endAt: interpretUtcFieldsInTimeZone(endFields, branch.timezone),
    });
  }

  const dayOfWeek = ((new Date(`${workDate}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const [weeklyScheduleRows] = await db.query<RowDataPacket[]>(
    `SELECT scheduled_start, scheduled_end, grace_period_minutes
     FROM employee_weekly_schedules
     WHERE user_id = ? AND branch_id = ? AND day_of_week = ?
       AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
     ORDER BY scheduled_start, valid_from DESC, id DESC`,
    [employee.id, branch.id, dayOfWeek, workDate, workDate]
  );
  for (const schedule of weeklyScheduleRows) {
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
    scheduleCandidates.push({
      scheduleId: null,
      gracePeriodMinutes: schedule.grace_period_minutes,
      startAt: interpretUtcFieldsInTimeZone(scheduledStartFields, branch.timezone),
      endAt: interpretUtcFieldsInTimeZone(scheduledEndFields, branch.timezone),
    });
  }

  const scheduleCandidate = selectScheduledShift(scheduleCandidates, nowServer);
  if (scheduleCandidate) {
    scheduleId = scheduleCandidate.scheduleId;
    gracePeriodSnapshot = Number(scheduleCandidate.gracePeriodMinutes ?? 10);
    scheduledStartSnapshot = formatDateTimeInTimeZone(scheduleCandidate.startAt, branch.timezone);
    scheduledEndSnapshot = formatDateTimeInTimeZone(scheduleCandidate.endAt, branch.timezone);
    lateMinutes = calculateLateMinutes(nowServer, scheduleCandidate.startAt, gracePeriodSnapshot);
  }

  if (employee.role === "EMPLOYEE" && scheduledStartSnapshot === null) {
    throw new AttendanceValidationError("No tienes un turno programado hoy en esta sucursal.");
  }

  // Store the evidence file outside the public web root.
  const photoSha256 = sha256Buffer(input.photoBuffer);
  const uploadsDir = path.resolve(getAttendanceUploadsDirectory(), "attendance", workDate);
  await fs.mkdir(uploadsDir, { recursive: true });
  const photoFileName = `u${employee.id}_${Date.now()}_${photoSha256.slice(0, 8)}.jpg`;
  const photoKey = `attendance/${workDate}/${photoFileName}`;
  const diskPath = path.join(uploadsDir, photoFileName);
  await fs.writeFile(diskPath, input.photoBuffer);

  const connection = await db.getConnection();
  let attendanceLogId: number;
  let integrityHash: string;
  try {
    await connection.beginTransaction();
    const [chainRows] = await connection.query<RowDataPacket[]>(
      "SELECT last_hash FROM attendance_integrity_chain WHERE id = 1 FOR UPDATE"
    );
    if (!chainRows[0]) throw new Error("No existe el estado inicial de la cadena de integridad.");
    const previousIntegrityHash = String(chainRows[0].last_hash);
    integrityHash = generateIntegrityHash({
      userId: employee.id,
      branchId: branch.id,
      workDate,
      checkInIso: nowServer.toISOString(),
      checkInLat: input.latitude,
      checkInLng: input.longitude,
      checkInPhotoSha256: photoSha256,
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      employeeEmail: employee.email,
      gracePeriodMinutes: gracePeriodSnapshot,
      scheduledStart: scheduledStartSnapshot,
      scheduledEnd: scheduledEndSnapshot,
      previousIntegrityHash,
      serverSecret: getIntegrityHmacSecret(),
    });

    const [insertRes] = await connection.execute<ResultSetHeader>(
      `INSERT INTO attendance_logs
        (user_id, employee_name_snapshot, employee_code_snapshot, employee_email_snapshot,
         branch_id, schedule_id, work_date,
         check_in_at, check_in_lat, check_in_lng, check_in_distance_meters, check_in_is_within_geofence,
         check_in_photo_key, check_in_photo_sha256, check_in_device_info,
         late_minutes, grace_period_snapshot, scheduled_start_snapshot, scheduled_end_snapshot, integrity_hash, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
      [
        employee.id,
        employee.fullName,
        employee.employeeCode,
        employee.email,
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
        gracePeriodSnapshot,
        scheduledStartSnapshot,
        scheduledEndSnapshot,
        integrityHash,
      ]
    );
    attendanceLogId = insertRes.insertId;
    await connection.execute(
      "UPDATE attendance_integrity_chain SET last_hash = ? WHERE id = 1",
      [integrityHash]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  return {
    attendanceLogId,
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
  const photoSha256 = sha256Buffer(input.photoBuffer);
  const uploadsDir = path.resolve(getAttendanceUploadsDirectory(), "attendance", workDate);
  await fs.mkdir(uploadsDir, { recursive: true });
  const photoFileName = `u${employee.id}_${Date.now()}_out_${photoSha256.slice(0, 8)}.jpg`;
  const photoKey = `attendance/${workDate}/${photoFileName}`;
  await fs.writeFile(path.join(uploadsDir, photoFileName), input.photoBuffer);
  const [updateResult] = await db.query<ResultSetHeader>(
    `UPDATE attendance_logs
     SET check_out_at = ?, status = 'CLOSED',
         check_out_lat = ?, check_out_lng = ?, check_out_distance_meters = ?,
         check_out_is_within_geofence = ?, check_out_photo_key = ?,
         check_out_photo_sha256 = ?, check_out_device_info = ?
     WHERE id = ? AND check_out_at IS NULL`,
    [
      checkOutSql,
      input.latitude,
      input.longitude,
      distanceMeters,
      withinGeofence ? 1 : 0,
      photoKey,
      photoSha256,
      input.deviceInfo ?? null,
      Number(attendance.id),
    ]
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

