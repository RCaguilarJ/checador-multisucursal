import bcrypt from "bcryptjs";
import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { getDbPool } from "../../config/database.js";
import { getIntegrityHmacSecret } from "../../config/environment.js";
import { formatDateInTimeZone, isValidTimeZone } from "../../utils/timezone.js";

export type UserRole = "ADMIN" | "MANAGER" | "EMPLOYEE" | "KIOSK";

export type AuthUser = {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  role: UserRole;
  branchId: number | null;
  branchName: string | null;
  privacyNoticeAccepted: boolean;
};

export const CURRENT_PRIVACY_NOTICE_VERSION = "v1.0-2027";

export type LoginUserRow = RowDataPacket & {
  id: number;
  employee_code: string;
  full_name: string;
  email: string | null;
  password_hash: string | null;
  role: UserRole;
  branch_id: number | null;
  branch_name: string | null;
  is_active: number | boolean;
  privacy_notice_accepted_at?: Date | string | null;
  privacy_notice_version?: string | null;
};
type UserRow = LoginUserRow;

export type LoginStage = "database_query" | "password_compare" | "token_generation";

export class InvalidCredentialsError extends Error {
  constructor() {
    super("El correo electrónico o la contraseña no son correctos.");
    this.name = "InvalidCredentialsError";
  }
}

export class LoginFlowError extends Error {
  constructor(
    readonly stage: LoginStage,
    readonly originalError: unknown,
  ) {
    super("No se pudo completar el inicio de sesión.");
    this.name = "LoginFlowError";
  }
}

export type LoginDependencies = {
  findUserByEmail: (email: string) => Promise<LoginUserRow | null>;
  comparePassword: (password: string, passwordHash: string) => Promise<boolean>;
  createToken: (user: AuthUser) => string;
};

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("Configura JWT_SECRET con una clave aleatoria de al menos 32 caracteres.");
  }
  return secret;
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: Number(row.id),
    employeeCode: String(row.employee_code),
    fullName: String(row.full_name),
    email: row.email ?? "",
    role: row.role,
    branchId: row.branch_id === null ? null : Number(row.branch_id),
    branchName: row.branch_name === null ? null : String(row.branch_name),
    privacyNoticeAccepted: Boolean(row.privacy_notice_accepted_at)
      && row.privacy_notice_version === CURRENT_PRIVACY_NOTICE_VERSION,
  };
}

export async function loginWithDependencies(email: string, password: string, dependencies: LoginDependencies): Promise<{
  user: AuthUser;
  token: string;
}> {
  let stage: LoginStage = "database_query";
  try {
    const row = await dependencies.findUserByEmail(email.trim());
    if (!row || !row.is_active || !row.email || !row.password_hash) {
      throw new InvalidCredentialsError();
    }

    stage = "password_compare";
    if (!(await dependencies.comparePassword(password, row.password_hash))) {
      throw new InvalidCredentialsError();
    }

    const user = toAuthUser(row);
    stage = "token_generation";
    const token = dependencies.createToken(user);
    return { user, token };
  } catch (error) {
    if (error instanceof InvalidCredentialsError) throw error;
    throw new LoginFlowError(stage, error);
  }
}

export async function login(email: string, password: string): Promise<{
  user: AuthUser;
  token: string;
}> {
  return loginWithDependencies(email, password, {
    async findUserByEmail(identifier) {
      const [rows] = await getDbPool().query<LoginUserRow[]>(
        `SELECT u.id, u.employee_code, u.full_name, u.email, u.password_hash,
                u.role, u.branch_id, b.name AS branch_name, u.is_active,
                u.privacy_notice_accepted_at, u.privacy_notice_version
         FROM users u
         LEFT JOIN branches b ON b.id = u.branch_id
         WHERE LOWER(u.email) = LOWER(?) AND u.is_active = TRUE
         LIMIT 1`,
        [identifier]
      );
      return rows[0] ?? null;
    },
    comparePassword: (plainText, passwordHash) => bcrypt.compare(plainText, passwordHash),
    createToken(user) {
      return jwt.sign(
        { role: user.role },
        getJwtSecret(),
        { subject: String(user.id), expiresIn: "8h" }
      );
    },
  });
}

export async function getUserById(userId: number): Promise<AuthUser | null> {
  const [rows] = await getDbPool().query<UserRow[]>(
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.password_hash,
            u.role, u.branch_id, b.name AS branch_name,
            u.privacy_notice_accepted_at, u.privacy_notice_version
     FROM users u
     LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.id = ? AND u.is_active = TRUE
     LIMIT 1`,
    [userId]
  );
  return rows[0] ? toAuthUser(rows[0]) : null;
}

export async function acceptCurrentPrivacyNotice(userId: number): Promise<void> {
  await getDbPool().execute(
    `UPDATE users
     SET privacy_notice_accepted_at = NOW(), privacy_notice_version = ?
     WHERE id = ? AND role = 'EMPLOYEE' AND is_active = TRUE`,
    [CURRENT_PRIVACY_NOTICE_VERSION, userId]
  );
}

export function verifyToken(token: string): { userId: number; role: UserRole } {
  const payload = jwt.verify(token, getJwtSecret());
  if (
    typeof payload === "string" ||
    !payload.sub ||
    typeof payload.role !== "string" ||
    !["ADMIN", "MANAGER", "EMPLOYEE", "KIOSK"].includes(payload.role)
  ) {
    throw new Error("La sesión no es válida.");
  }
  return { userId: Number(payload.sub), role: payload.role as UserRole };
}



export type EmployeeShiftSchedule = {
  branchId: number;
  branchName: string;
  dayOfWeek: number;
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  gracePeriodMinutes: number;
};

export type EmployeeDateSchedule = {
  id: number;
  branchId: number;
  branchName: string;
  workDate: string;
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  gracePeriodMinutes: number;
};

export type ManagedUser = AuthUser & {
  isActive: boolean;
  schedules: EmployeeShiftSchedule[];
  dateSchedules: EmployeeDateSchedule[];
};

export type DateScheduleInput = Omit<EmployeeDateSchedule, "id" | "branchName">;

export type ManagedUserInput = {
  employeeCode: string;
  fullName: string;
  email: string;
  password?: string;
  pin?: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE";
  branchId: number | null;
  schedules: Array<Omit<EmployeeShiftSchedule, "branchName">>;
  dateSchedules: DateScheduleInput[];
};

type ManagedUserRow = UserRow & { is_active: number | boolean };

export async function listManagedUsers(): Promise<ManagedUser[]> {
  const db = getDbPool();
  const [rows] = await db.query<ManagedUserRow[]>(
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.password_hash,
            u.role, u.branch_id, b.name AS branch_name, u.is_active,
            u.privacy_notice_accepted_at, u.privacy_notice_version
     FROM users u
     LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.role IN ('ADMIN', 'MANAGER', 'EMPLOYEE')
     ORDER BY u.role, u.full_name`
  );
  const [scheduleRows] = await db.query<RowDataPacket[]>(
    `SELECT ews.user_id, ews.branch_id, b.name AS branch_name, ews.day_of_week,
            ews.shift_name, ews.grace_period_minutes,
            DATE_FORMAT(scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(scheduled_end, '%H:%i') AS scheduled_end
     FROM employee_weekly_schedules ews
     INNER JOIN branches b ON b.id = ews.branch_id
     WHERE ews.valid_to IS NULL
     ORDER BY ews.user_id, ews.day_of_week, ews.scheduled_start`
  );
  const [dateScheduleRows] = await db.query<RowDataPacket[]>(
    `SELECT es.id, es.user_id, es.branch_id, b.name AS branch_name,
            DATE_FORMAT(es.work_date, '%Y-%m-%d') AS work_date,
            COALESCE(st.name, 'Turno extraordinario') AS shift_name,
            DATE_FORMAT(es.scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(es.scheduled_end, '%H:%i') AS scheduled_end,
            COALESCE(st.grace_period_minutes, 10) AS grace_period_minutes
     FROM employee_schedules es
     INNER JOIN branches b ON b.id = es.branch_id
     LEFT JOIN shift_templates st ON st.id = es.shift_template_id
     WHERE es.work_date >= DATE_SUB(CURDATE(), INTERVAL 1 DAY)
       AND es.is_day_off = FALSE
     ORDER BY es.user_id, es.work_date, es.scheduled_start`
  );
  const schedulesByUser = new Map<number, EmployeeShiftSchedule[]>();
  for (const schedule of scheduleRows) {
    const userId = Number(schedule.user_id);
    const current = schedulesByUser.get(userId) ?? [];
    current.push({
      branchId: Number(schedule.branch_id),
      branchName: String(schedule.branch_name),
      dayOfWeek: Number(schedule.day_of_week),
      shiftName: String(schedule.shift_name),
      scheduledStartTime: String(schedule.scheduled_start),
      scheduledEndTime: String(schedule.scheduled_end),
      gracePeriodMinutes: Number(schedule.grace_period_minutes),
    });
    schedulesByUser.set(userId, current);
  }
  const dateSchedulesByUser = new Map<number, EmployeeDateSchedule[]>();
  for (const schedule of dateScheduleRows) {
    const userId = Number(schedule.user_id);
    const current = dateSchedulesByUser.get(userId) ?? [];
    current.push({
      id: Number(schedule.id),
      branchId: Number(schedule.branch_id),
      branchName: String(schedule.branch_name),
      workDate: String(schedule.work_date),
      shiftName: String(schedule.shift_name),
      scheduledStartTime: String(schedule.scheduled_start),
      scheduledEndTime: String(schedule.scheduled_end),
      gracePeriodMinutes: Number(schedule.grace_period_minutes),
    });
    dateSchedulesByUser.set(userId, current);
  }
  return rows.map((row) => {
    const userId = Number(row.id);
    return {
      ...toAuthUser(row),
      isActive: Boolean(row.is_active),
      schedules: schedulesByUser.get(userId) ?? [],
      dateSchedules: dateSchedulesByUser.get(userId) ?? [],
    };
  });
}

export type BranchRecord = { id: number; name: string; address: string; latitude: number; longitude: number; geofenceRadiusMeters: number; timezone: string; isActive: boolean };

function toBranchRecord(row: RowDataPacket): BranchRecord {
  return { id: Number(row.id), name: String(row.name), address: String(row.address ?? ""), latitude: Number(row.latitude), longitude: Number(row.longitude), geofenceRadiusMeters: Number(row.geofence_radius_meters), timezone: String(row.timezone), isActive: Boolean(row.is_active) };
}

export async function listActiveBranches(): Promise<Array<{ id: number; name: string }>> {
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    "SELECT id, name FROM branches WHERE is_active = TRUE ORDER BY name"
  );
  return rows.map((row) => ({ id: Number(row.id), name: String(row.name) }));
}

export async function listBranches(): Promise<BranchRecord[]> {
  const [rows] = await getDbPool().query<RowDataPacket[]>("SELECT id, name, address, latitude, longitude, geofence_radius_meters, timezone, is_active FROM branches ORDER BY name");
  return rows.map(toBranchRecord);
}

export type BranchInput = { name: string; address: string; latitude: number; longitude: number; geofenceRadiusMeters: number; timezone: string };

function validateBranch(input: BranchInput): void {
  if (!input.name.trim() || !input.address.trim()) throw new Error("El nombre y la dirección son obligatorios.");
  if (!Number.isFinite(input.latitude) || Math.abs(input.latitude) > 90 || !Number.isFinite(input.longitude) || Math.abs(input.longitude) > 180) throw new Error("Selecciona una ubicación válida en el mapa.");
  if (!Number.isInteger(input.geofenceRadiusMeters) || input.geofenceRadiusMeters < 10 || input.geofenceRadiusMeters > 1000) throw new Error("El radio debe estar entre 10 y 1000 metros.");
  if (!input.timezone.trim() || !isValidTimeZone(input.timezone.trim())) {
    throw new Error("Selecciona una zona horaria IANA válida para la sucursal.");
  }
}

export async function createBranch(input: BranchInput): Promise<BranchRecord> {
  validateBranch(input);
  const [result] = await getDbPool().execute<import("mysql2").ResultSetHeader>("INSERT INTO branches (name, address, latitude, longitude, geofence_radius_meters, timezone, is_active) VALUES (?, ?, ?, ?, ?, ?, TRUE)", [input.name.trim(), input.address.trim(), input.latitude, input.longitude, input.geofenceRadiusMeters, input.timezone.trim()]);
  const [rows] = await getDbPool().query<RowDataPacket[]>("SELECT id, name, address, latitude, longitude, geofence_radius_meters, timezone, is_active FROM branches WHERE id = ?", [result.insertId]);
  return toBranchRecord(rows[0]!);
}

export async function updateBranch(id: number, input: BranchInput & { isActive: boolean }): Promise<BranchRecord> {
  validateBranch(input);
  const db = getDbPool();
  const [result] = await db.execute<import("mysql2").ResultSetHeader>("UPDATE branches SET name = ?, address = ?, latitude = ?, longitude = ?, geofence_radius_meters = ?, timezone = ?, is_active = ? WHERE id = ?", [input.name.trim(), input.address.trim(), input.latitude, input.longitude, input.geofenceRadiusMeters, input.timezone.trim(), input.isActive, id]);
  if (result.affectedRows === 0) throw new Error("La sucursal no existe.");
  const [rows] = await db.query<RowDataPacket[]>("SELECT id, name, address, latitude, longitude, geofence_radius_meters, timezone, is_active FROM branches WHERE id = ?", [id]);
  return toBranchRecord(rows[0]!);
}

export async function deleteBranch(id: number): Promise<void> {
  const db = getDbPool();
  const [users] = await db.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM users WHERE branch_id = ? AND is_active = TRUE", [id]);
  const [logs] = await db.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM attendance_logs WHERE branch_id = ?", [id]);
  if (Number(users[0]?.total ?? 0) || Number(logs[0]?.total ?? 0)) {
    const [result] = await db.execute<import("mysql2").ResultSetHeader>("UPDATE branches SET is_active = FALSE WHERE id = ?", [id]);
    if (!result.affectedRows) throw new Error("La sucursal no existe.");
    return;
  }
  const [result] = await db.execute<import("mysql2").ResultSetHeader>("DELETE FROM branches WHERE id = ?", [id]);
  if (!result.affectedRows) throw new Error("La sucursal no existe.");
}

function validateManagedUser(input: ManagedUserInput): void {
  if (!input.employeeCode.trim() || !input.fullName.trim()) {
    throw new Error("El código y el nombre son obligatorios.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
    throw new Error("Introduce un correo electrónico válido.");
  }
  if (!["ADMIN", "MANAGER", "EMPLOYEE"].includes(input.role)) {
    throw new Error("El rol seleccionado no es válido.");
  }
  if (input.role !== "ADMIN" && (!Number.isInteger(input.branchId) || !input.branchId)) {
    throw new Error("Selecciona un centro de trabajo para esta cuenta.");
  }
  if (input.password !== undefined && input.password.length < 8) {
    throw new Error("La contraseña debe tener al menos ocho caracteres.");
  }
  if (input.pin !== undefined && !/^\d{4}$/.test(input.pin)) {
    throw new Error("El PIN de terminal debe tener exactamente cuatro cifras.");
  }
  if (input.role === "EMPLOYEE") {
    if (!input.schedules.length) {
      throw new Error("Configura al menos un turno para el empleado.");
    }
    const uniqueShifts = new Set<string>();
    const shiftsByDay = new Map<number, Array<{ start: number; end: number }>>();
    for (const shift of input.schedules) {
      const start = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shift.scheduledStartTime)
        ? Number(shift.scheduledStartTime.slice(0, 2)) * 60 + Number(shift.scheduledStartTime.slice(3))
        : -1;
      const endTimeValid = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shift.scheduledEndTime);
      const end = endTimeValid
        ? Number(shift.scheduledEndTime.slice(0, 2)) * 60 + Number(shift.scheduledEndTime.slice(3))
        : -1;
      if (
        !Number.isInteger(shift.branchId) || shift.branchId <= 0
        || !Number.isInteger(shift.dayOfWeek) || shift.dayOfWeek < 1 || shift.dayOfWeek > 7
        || !shift.shiftName.trim()
        || start < 0 || end < 0 || start === end
        || !Number.isInteger(shift.gracePeriodMinutes) || shift.gracePeriodMinutes < 0 || shift.gracePeriodMinutes > 120
      ) {
        throw new Error("Revisa la sucursal, día, nombre, horario y tolerancia de cada turno.");
      }
      const identity = `${shift.branchId}:${shift.dayOfWeek}:${shift.scheduledStartTime}`;
      if (uniqueShifts.has(identity)) throw new Error("No puede haber dos turnos iguales el mismo día y sucursal.");
      uniqueShifts.add(identity);
      const dayShifts = shiftsByDay.get(shift.dayOfWeek) ?? [];
      const endOnTimeline = end <= start ? end + 1440 : end;
      if (dayShifts.some((other) => start < other.end && other.start < endOnTimeline)) {
        throw new Error("Los horarios de un mismo día no pueden traslaparse.");
      }
      dayShifts.push({ start, end: endOnTimeline });
      shiftsByDay.set(shift.dayOfWeek, dayShifts);
    }

    const datedShiftIdentities = new Set<string>();
    for (const shift of input.dateSchedules) {
      const start = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shift.scheduledStartTime)
        ? Number(shift.scheduledStartTime.slice(0, 2)) * 60 + Number(shift.scheduledStartTime.slice(3))
        : -1;
      const end = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shift.scheduledEndTime)
        ? Number(shift.scheduledEndTime.slice(0, 2)) * 60 + Number(shift.scheduledEndTime.slice(3))
        : -1;
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(shift.workDate)
        ? new Date(`${shift.workDate}T00:00:00.000Z`)
        : null;
      if (
        !Number.isInteger(shift.branchId) || shift.branchId <= 0
        || !parsedDate || Number.isNaN(parsedDate.getTime())
        || parsedDate.toISOString().slice(0, 10) !== shift.workDate
        || !shift.shiftName.trim() || shift.shiftName.trim().length > 100
        || start < 0 || end < 0 || start === end
        || !Number.isInteger(shift.gracePeriodMinutes) || shift.gracePeriodMinutes < 0 || shift.gracePeriodMinutes > 120
      ) {
        throw new Error("Revisa la sucursal, fecha, nombre, horario y tolerancia del turno extraordinario.");
      }
      const identity = `${shift.branchId}:${shift.workDate}:${shift.scheduledStartTime}`;
      if (datedShiftIdentities.has(identity)) {
        throw new Error("No puede haber dos turnos extraordinarios iguales en la misma sucursal, fecha y hora.");
      }
      datedShiftIdentities.add(identity);
    }
  }
}

export function hashKioskPinLookup(pin: string): string {
  return createHmac("sha256", getIntegrityHmacSecret())
    .update(`attendance-kiosk-pin:${pin}`)
    .digest("hex");
}

export async function resolveEmployeeIdByKioskPin(pin: string): Promise<number | null> {
  if (!/^\d{4}$/.test(pin)) return null;
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT id, pin_hash
     FROM users
     WHERE role = 'EMPLOYEE' AND is_active = TRUE AND pin_lookup_hash = ?
     LIMIT 1`,
    [hashKioskPinLookup(pin)]
  );
  const row = rows[0];
  if (!row || typeof row.pin_hash !== "string" || !(await bcrypt.compare(pin, row.pin_hash))) {
    return null;
  }
  return Number(row.id);
}

async function ensureBranchExists(branchId: number | null): Promise<void> {
  if (branchId === null) return;
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    "SELECT id FROM branches WHERE id = ? AND is_active = TRUE LIMIT 1",
    [branchId]
  );
  if (rows.length === 0) throw new Error("El centro de trabajo seleccionado no existe o está inactivo.");
}

async function getScheduleEffectiveDate(
  connection: PoolConnection,
  userId: number,
  branchId: number | null,
  daysFromToday: number
): Promise<string> {
  let timeZone: string | null = null;
  if (branchId !== null) {
    const [branchRows] = await connection.query<RowDataPacket[]>(
      "SELECT timezone FROM branches WHERE id = ? LIMIT 1",
      [branchId]
    );
    if (branchRows[0]) timeZone = String(branchRows[0].timezone);
  } else {
    const [scheduleRows] = await connection.query<RowDataPacket[]>(
      `SELECT b.timezone
       FROM employee_weekly_schedules ews
       INNER JOIN branches b ON b.id = ews.branch_id
       WHERE ews.user_id = ?
       ORDER BY ews.valid_from DESC
       LIMIT 1`,
      [userId]
    );
    if (scheduleRows[0]) timeZone = String(scheduleRows[0].timezone);
  }

  const date = formatDateInTimeZone(new Date(), timeZone ?? "America/Mexico_City");
  if (daysFromToday === 0) return date;
  const nextDate = new Date(`${date}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + daysFromToday);
  return nextDate.toISOString().slice(0, 10);
}

async function replaceWeeklySchedule(
  connection: PoolConnection,
  userId: number,
  schedules: ManagedUserInput["schedules"],
  effectiveDate: string
): Promise<void> {
  await connection.execute(
    `UPDATE employee_weekly_schedules
     SET valid_to = DATE_SUB(?, INTERVAL 1 DAY)
     WHERE user_id = ? AND valid_to IS NULL AND valid_from < ?`,
    [effectiveDate, userId, effectiveDate]
  );
  await connection.execute(
    "DELETE FROM employee_weekly_schedules WHERE user_id = ? AND valid_from >= ?",
    [userId, effectiveDate]
  );
  for (const schedule of schedules) {
    await connection.execute(
      `INSERT INTO employee_weekly_schedules
        (user_id, branch_id, day_of_week, shift_name, scheduled_start, scheduled_end, grace_period_minutes, valid_from)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        schedule.branchId,
        schedule.dayOfWeek,
        schedule.shiftName.trim(),
        schedule.scheduledStartTime,
        schedule.scheduledEndTime,
        schedule.gracePeriodMinutes,
        effectiveDate,
      ]
    );
  }
}

async function addDateSpecificSchedules(
  connection: PoolConnection,
  userId: number,
  schedules: DateScheduleInput[],
): Promise<void> {
  for (const schedule of schedules) {
    const [branchRows] = await connection.query<RowDataPacket[]>(
      "SELECT timezone FROM branches WHERE id = ? AND is_active = TRUE LIMIT 1",
      [schedule.branchId],
    );
    if (!branchRows[0]) throw new Error("La sucursal del turno extraordinario no existe o está inactiva.");
    const today = formatDateInTimeZone(new Date(), String(branchRows[0].timezone));
    if (schedule.workDate < today) {
      throw new Error("La fecha del turno extraordinario no puede estar en el pasado.");
    }

    const startTime = schedule.scheduledStartTime;
    const endTime = schedule.scheduledEndTime;
    const startMinute = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3));
    const endMinute = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3));
    const endWorkDate = endMinute <= startMinute
      ? (() => {
          const date = new Date(`${schedule.workDate}T00:00:00Z`);
          date.setUTCDate(date.getUTCDate() + 1);
          return date.toISOString().slice(0, 10);
        })()
      : schedule.workDate;
    const templateName = `${schedule.shiftName.trim().slice(0, 30)} ${userId}-${schedule.workDate.replace(/-/g, "")}-${startTime.replace(/:/g, "")}`;
    const [templateRows] = await connection.query<RowDataPacket[]>(
      `SELECT id FROM shift_templates
       WHERE branch_id = ? AND name = ?
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [schedule.branchId, templateName],
    );
    let shiftTemplateId: number;
    if (templateRows[0]) {
      shiftTemplateId = Number(templateRows[0].id);
      await connection.execute(
        `UPDATE shift_templates
         SET start_time = ?, end_time = ?, grace_period_minutes = ?
         WHERE id = ?`,
        [`${startTime}:00`, `${endTime}:00`, schedule.gracePeriodMinutes, shiftTemplateId],
      );
    } else {
      const [templateResult] = await connection.execute<import("mysql2").ResultSetHeader>(
        `INSERT INTO shift_templates
          (branch_id, name, start_time, end_time, grace_period_minutes)
         VALUES (?, ?, ?, ?, ?)`,
        [schedule.branchId, templateName, `${startTime}:00`, `${endTime}:00`, schedule.gracePeriodMinutes],
      );
      shiftTemplateId = templateResult.insertId;
    }

    const scheduledStart = `${schedule.workDate} ${startTime}:00`;
    const scheduledEnd = `${endWorkDate} ${endTime}:00`;
    const [dateScheduleRows] = await connection.query<RowDataPacket[]>(
      `SELECT id FROM employee_schedules
       WHERE user_id = ? AND branch_id = ? AND work_date = ? AND scheduled_start = ?
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [userId, schedule.branchId, schedule.workDate, scheduledStart],
    );
    if (dateScheduleRows[0]) {
      await connection.execute(
        `UPDATE employee_schedules
         SET shift_template_id = ?, scheduled_end = ?, is_day_off = FALSE
         WHERE id = ?`,
        [shiftTemplateId, scheduledEnd, Number(dateScheduleRows[0].id)],
      );
    } else {
      await connection.execute(
        `INSERT INTO employee_schedules
          (user_id, branch_id, shift_template_id, work_date, scheduled_start, scheduled_end, is_day_off)
         VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
        [userId, schedule.branchId, shiftTemplateId, schedule.workDate, scheduledStart, scheduledEnd],
      );
    }
  }
}

export async function createManagedUser(input: ManagedUserInput): Promise<ManagedUser> {
  validateManagedUser(input);
  if (!input.password) throw new Error("La contraseña inicial es obligatoria.");
  await ensureBranchExists(input.role === "ADMIN" ? null : input.branchId);
  for (const schedule of input.schedules) await ensureBranchExists(schedule.branchId);
  for (const schedule of input.dateSchedules) await ensureBranchExists(schedule.branchId);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const pinHash = input.pin ? await bcrypt.hash(input.pin, 12) : null;
  const pinLookupHash = input.pin ? hashKioskPinLookup(input.pin) : null;
  const connection = await getDbPool().getConnection();
  let userId: number;
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute<import("mysql2").ResultSetHeader>(
      `INSERT INTO users
        (branch_id, employee_code, full_name, email, password_hash, pin_hash, pin_lookup_hash, role,
         privacy_notice_accepted_at, privacy_notice_version, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'ADMIN' THEN NOW() ELSE NULL END, 'v1.0-2027', TRUE)`,
      [input.role === "ADMIN" ? null : input.branchId, input.employeeCode.trim(), input.fullName.trim(), input.email.trim(), passwordHash, pinHash, pinLookupHash, input.role, input.role]
    );
    userId = result.insertId;
    if (input.role === "EMPLOYEE") {
      const effectiveDate = await getScheduleEffectiveDate(connection, userId, input.branchId, 0);
      await replaceWeeklySchedule(connection, userId, input.schedules, effectiveDate);
      await addDateSpecificSchedules(connection, userId, input.dateSchedules);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const user = await getManagedUserById(userId);
  if (!user) throw new Error("No se ha podido recuperar la cuenta creada.");
  return user;
}

export async function updateManagedUser(userId: number, input: ManagedUserInput): Promise<ManagedUser> {
  validateManagedUser(input);
  await ensureBranchExists(input.role === "ADMIN" ? null : input.branchId);
  for (const schedule of input.schedules) await ensureBranchExists(schedule.branchId);
  for (const schedule of input.dateSchedules) await ensureBranchExists(schedule.branchId);
  const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : null;
  const pinHash = input.pin ? await bcrypt.hash(input.pin, 12) : null;
  const pinLookupHash = input.pin ? hashKioskPinLookup(input.pin) : null;
  const connection = await getDbPool().getConnection();
  try {
    await connection.beginTransaction();
    const [existingRows] = await connection.query<RowDataPacket[]>(
      "SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1",
      [userId]
    );
    const existing = existingRows[0];
    if (!existing || !["ADMIN", "MANAGER", "EMPLOYEE"].includes(String(existing.role))) {
      throw new Error("La cuenta no existe o no se puede modificar.");
    }
    if (String(existing.role) === "ADMIN" && Boolean(existing.is_active) && input.role !== "ADMIN") {
      const [admins] = await connection.query<RowDataPacket[]>(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'ADMIN' AND is_active = TRUE"
      );
      if (Number(admins[0]?.total ?? 0) <= 1) throw new Error("No puedes cambiar el rol del único administrador activo.");
    }

    await connection.execute(
      `UPDATE users SET branch_id = ?, employee_code = ?, full_name = ?, email = ?, role = ?,
        password_hash = COALESCE(?, password_hash),
        pin_hash = COALESCE(?, pin_hash),
        pin_lookup_hash = COALESCE(?, pin_lookup_hash)
       WHERE id = ?`,
      [input.role === "ADMIN" ? null : input.branchId, input.employeeCode.trim(), input.fullName.trim(), input.email.trim(), input.role, passwordHash, pinHash, pinLookupHash, userId]
    );
    const effectiveDate = await getScheduleEffectiveDate(
      connection,
      userId,
      input.role === "ADMIN" ? null : input.branchId,
      1
    );
    await replaceWeeklySchedule(connection, userId, input.role === "EMPLOYEE" ? input.schedules : [], effectiveDate);
    if (input.role === "EMPLOYEE") {
      await addDateSpecificSchedules(connection, userId, input.dateSchedules);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const user = await getManagedUserById(userId);
  if (!user) throw new Error("No se ha podido recuperar la cuenta modificada.");
  return user;
}

async function getManagedUserById(userId: number): Promise<ManagedUser | null> {
  const [rows] = await getDbPool().query<ManagedUserRow[]>(
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.password_hash,
            u.role, u.branch_id, b.name AS branch_name, u.is_active,
            u.privacy_notice_accepted_at, u.privacy_notice_version
     FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.id = ? LIMIT 1`,
    [userId]
  );
  const row = rows[0];
  if (!row) return null;
  const [scheduleRows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT ews.branch_id, b.name AS branch_name, day_of_week,
            shift_name, grace_period_minutes,
            DATE_FORMAT(scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(scheduled_end, '%H:%i') AS scheduled_end
     FROM employee_weekly_schedules ews
     INNER JOIN branches b ON b.id = ews.branch_id
     WHERE user_id = ? AND valid_to IS NULL
     ORDER BY day_of_week, scheduled_start`,
    [userId]
  );
  const [dateScheduleRows] = await getDbPool().query<RowDataPacket[]>(
    `SELECT es.id, es.branch_id, b.name AS branch_name,
            DATE_FORMAT(es.work_date, '%Y-%m-%d') AS work_date,
            COALESCE(st.name, 'Turno extraordinario') AS shift_name,
            DATE_FORMAT(es.scheduled_start, '%H:%i') AS scheduled_start,
            DATE_FORMAT(es.scheduled_end, '%H:%i') AS scheduled_end,
            COALESCE(st.grace_period_minutes, 10) AS grace_period_minutes
     FROM employee_schedules es
     INNER JOIN branches b ON b.id = es.branch_id
     LEFT JOIN shift_templates st ON st.id = es.shift_template_id
     WHERE es.user_id = ? AND es.work_date >= DATE_SUB(CURDATE(), INTERVAL 1 DAY)
       AND es.is_day_off = FALSE
     ORDER BY es.work_date, es.scheduled_start`,
    [userId],
  );
  return {
    ...toAuthUser(row),
    isActive: Boolean(row.is_active),
    schedules: scheduleRows.map((schedule) => ({
      branchId: Number(schedule.branch_id),
      branchName: String(schedule.branch_name),
      dayOfWeek: Number(schedule.day_of_week),
      shiftName: String(schedule.shift_name),
      scheduledStartTime: String(schedule.scheduled_start),
      scheduledEndTime: String(schedule.scheduled_end),
      gracePeriodMinutes: Number(schedule.grace_period_minutes),
    })),
    dateSchedules: dateScheduleRows.map((schedule) => ({
      id: Number(schedule.id),
      branchId: Number(schedule.branch_id),
      branchName: String(schedule.branch_name),
      workDate: String(schedule.work_date),
      shiftName: String(schedule.shift_name),
      scheduledStartTime: String(schedule.scheduled_start),
      scheduledEndTime: String(schedule.scheduled_end),
      gracePeriodMinutes: Number(schedule.grace_period_minutes),
    })),
  };
}

export async function deleteManagedUser(userId: number, currentAdminId: number): Promise<void> {
  if (userId === currentAdminId) throw new Error("No puedes eliminar tu propia cuenta mientras tienes la sesión abierta.");
  const db = getDbPool();
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT role, is_active FROM users WHERE id = ? LIMIT 1",
    [userId]
  );
  const target = rows[0];
  if (!target || !["ADMIN", "MANAGER", "EMPLOYEE"].includes(String(target.role))) {
    throw new Error("La cuenta no existe o no se puede eliminar.");
  }
  if (String(target.role) === "ADMIN" && Boolean(target.is_active)) {
    const [admins] = await db.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM users WHERE role = 'ADMIN' AND is_active = TRUE"
    );
    if (Number(admins[0]?.total ?? 0) <= 1) throw new Error("No puedes eliminar el único administrador activo.");
  }
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM users WHERE id = ?", [userId]);
    await connection.execute("DELETE FROM employee_weekly_schedules WHERE user_id = ?", [userId]);
    await connection.commit();
  } catch {
    await connection.rollback();
    await db.execute("UPDATE users SET is_active = FALSE WHERE id = ?", [userId]);
  } finally {
    connection.release();
  }
}
