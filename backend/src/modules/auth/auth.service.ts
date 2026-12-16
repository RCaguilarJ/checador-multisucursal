import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { RowDataPacket } from "mysql2";
import { getDbPool } from "../../config/database.js";
import { isValidTimeZone } from "../../utils/timezone.js";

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



export type ManagedUser = AuthUser & { isActive: boolean };

export type ManagedUserInput = {
  employeeCode: string;
  fullName: string;
  email: string;
  password?: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE";
  branchId: number | null;
};

type ManagedUserRow = UserRow & { is_active: number | boolean };

export async function listManagedUsers(): Promise<ManagedUser[]> {
  const [rows] = await getDbPool().query<ManagedUserRow[]>(
    `SELECT u.id, u.employee_code, u.full_name, u.email, u.password_hash,
            u.role, u.branch_id, b.name AS branch_name, u.is_active,
            u.privacy_notice_accepted_at, u.privacy_notice_version
     FROM users u
     LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.role IN ('ADMIN', 'MANAGER', 'EMPLOYEE')
     ORDER BY u.role, u.full_name`
  );
  return rows.map((row) => ({ ...toAuthUser(row), isActive: Boolean(row.is_active) }));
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
}

async function ensureBranchExists(branchId: number | null): Promise<void> {
  if (branchId === null) return;
  const [rows] = await getDbPool().query<RowDataPacket[]>(
    "SELECT id FROM branches WHERE id = ? AND is_active = TRUE LIMIT 1",
    [branchId]
  );
  if (rows.length === 0) throw new Error("El centro de trabajo seleccionado no existe o está inactivo.");
}

export async function createManagedUser(input: ManagedUserInput): Promise<ManagedUser> {
  validateManagedUser(input);
  if (!input.password) throw new Error("La contraseña inicial es obligatoria.");
  await ensureBranchExists(input.role === "ADMIN" ? null : input.branchId);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const [result] = await getDbPool().execute<import("mysql2").ResultSetHeader>(
    `INSERT INTO users
      (branch_id, employee_code, full_name, email, password_hash, role,
       privacy_notice_accepted_at, privacy_notice_version, is_active)
     VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 'ADMIN' THEN NOW() ELSE NULL END, 'v1.0-2027', TRUE)`,
    [input.role === "ADMIN" ? null : input.branchId, input.employeeCode.trim(), input.fullName.trim(), input.email.trim(), passwordHash, input.role, input.role]
  );
  const user = await getManagedUserById(result.insertId);
  if (!user) throw new Error("No se ha podido recuperar la cuenta creada.");
  return user;
}

export async function updateManagedUser(userId: number, input: ManagedUserInput): Promise<ManagedUser> {
  validateManagedUser(input);
  await ensureBranchExists(input.role === "ADMIN" ? null : input.branchId);
  const db = getDbPool();
  const [existingRows] = await db.query<RowDataPacket[]>(
    "SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1",
    [userId]
  );
  const existing = existingRows[0];
  if (!existing || !["ADMIN", "MANAGER", "EMPLOYEE"].includes(String(existing.role))) {
    throw new Error("La cuenta no existe o no se puede modificar.");
  }
  if (String(existing.role) === "ADMIN" && Boolean(existing.is_active) && input.role !== "ADMIN") {
    const [admins] = await db.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM users WHERE role = 'ADMIN' AND is_active = TRUE"
    );
    if (Number(admins[0]?.total ?? 0) <= 1) throw new Error("No puedes cambiar el rol del único administrador activo.");
  }

  const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : null;
  await db.execute(
    `UPDATE users SET branch_id = ?, employee_code = ?, full_name = ?, email = ?, role = ?,
      password_hash = COALESCE(?, password_hash)
     WHERE id = ?`,
    [input.role === "ADMIN" ? null : input.branchId, input.employeeCode.trim(), input.fullName.trim(), input.email.trim(), input.role, passwordHash, userId]
  );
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
  return row ? { ...toAuthUser(row), isActive: Boolean(row.is_active) } : null;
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
  try {
    await db.execute("DELETE FROM users WHERE id = ?", [userId]);
  } catch {
    await db.execute("UPDATE users SET is_active = FALSE WHERE id = ?", [userId]);
  }
}
