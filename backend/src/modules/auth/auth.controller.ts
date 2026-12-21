import { Router, type Request, type Response } from "express";
import { acceptCurrentPrivacyNotice, createBranch, createManagedUser, deleteBranch, deleteManagedUser, getUserById, InvalidCredentialsError, listActiveBranches, listBranches, listManagedUsers, LoginFlowError, login, updateBranch, updateManagedUser, verifyToken, type BranchInput, type ManagedUserInput } from "./auth.service.js";
import { allowRoles, requireAuth } from "./auth.middleware.js";
import { getDbPool } from "../../config/database.js";

export const authRouter = Router();

export function loginFailureHttpStatus(error: unknown): 401 | 500 {
  return error instanceof InvalidCredentialsError ? 401 : 500;
}

export function sanitizeAuthErrorText(value: string): string {
  return value
    .replace(/\b(?:mysql|mariadb):\/\/[^\s'"<>]+/gi, "[REDACTED_CONNECTION_STRING]")
    .replace(/(\b(?:password|passwd|pwd|db_password|jwt_secret|integrity_hmac_secret|token|secret)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[REDACTED]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]");
}

authRouter.post("/login", async (req: Request, res: Response) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!email || !password) {
    res.status(400).json({ message: "Introduce tu correo electrónico y contraseña." });
    return;
  }

  try {
    res.json(await login(email, password));
  } catch (error) {
    if (loginFailureHttpStatus(error) === 401) {
      res.status(401).json({ message: "El correo electrónico o la contraseña no son correctos." });
      return;
    }

    const originalError = error instanceof LoginFlowError ? error.originalError : error;
    const errorObject = originalError instanceof Error ? originalError : null;
    const codeValue = originalError && typeof originalError === "object" && "code" in originalError
      ? originalError.code
      : undefined;
    const safeCode = typeof codeValue === "string" && /^[A-Z0-9_]+$/i.test(codeValue)
      ? codeValue
      : undefined;
    console.error("[AUTH] Error de login", {
      stage: error instanceof LoginFlowError ? error.stage : "login_handler",
      name: errorObject?.name ?? typeof originalError,
      message: errorObject ? sanitizeAuthErrorText(errorObject.message) : "Excepción que no es una instancia de Error.",
      code: safeCode,
      stack: errorObject?.stack ? sanitizeAuthErrorText(errorObject.stack) : undefined,
    });
    res.status(500).json({ message: "No se ha podido iniciar sesión." });
  }
});

authRouter.post("/privacy-notice/accept", requireAuth, allowRoles("EMPLOYEE"), async (req: Request, res: Response) => {
  try {
    await acceptCurrentPrivacyNotice(req.authUser!.id);
    res.json({ privacyNoticeAccepted: true });
  } catch {
    console.error("[AUTH] No se pudo guardar la aceptación del aviso de privacidad.");
    res.status(500).json({ message: "No se ha podido guardar la aceptación. Inténtalo de nuevo." });
  }
});

authRouter.get("/me", async (req: Request, res: Response) => {
  const authorization = req.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) {
    res.status(401).json({ message: "Inicia sesión para continuar." });
    return;
  }

  try {
    const identity = verifyToken(token);
    const user = await getUserById(identity.userId);
    if (!user) {
      res.status(401).json({ message: "La cuenta ya no está activa." });
      return;
    }
    res.json({ user });
  } catch {
    res.status(401).json({ message: "La sesión ha caducado. Inicia sesión de nuevo." });
  }
});


const adminOnly = [requireAuth, allowRoles("ADMIN")];

authRouter.get("/users", ...adminOnly, async (_req: Request, res: Response) => {
  try {
    const [users, branches] = await Promise.all([listManagedUsers(), listActiveBranches()]);
    res.json({ users, branches });
  } catch {
    console.error("[AUTH] No se pudieron cargar las cuentas.");
    res.status(500).json({ message: "No se pudieron cargar las cuentas de acceso." });
  }
});

authRouter.post("/users", ...adminOnly, async (req: Request, res: Response) => {
  try {
    const user = await createManagedUser(parseManagedUser(req.body));
    res.status(201).json({ user });
  } catch (error) {
    sendUserError(res, error, "create-user");
  }
});

authRouter.put("/users/:id", ...adminOnly, async (req: Request, res: Response) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ message: "El identificador de la cuenta no es válido." });
    return;
  }
  try {
    const user = await updateManagedUser(userId, parseManagedUser(req.body));
    res.json({ user });
  } catch (error) {
    sendUserError(res, error, "update-user");
  }
});

authRouter.delete("/users/:id", ...adminOnly, async (req: Request, res: Response) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ message: "El identificador de la cuenta no es válido." });
    return;
  }
  try {
    await deleteManagedUser(userId, req.authUser!.id);
    res.status(204).end();
  } catch (error) {
    sendUserError(res, error, "delete-user");
  }
});

authRouter.get("/branches", ...adminOnly, async (_req, res) => {
  try { res.json({ branches: await listBranches() }); }
  catch (error) { sendBranchError(res, error); }
});

authRouter.post("/branches", ...adminOnly, async (req, res) => {
  try { res.status(201).json({ branch: await createBranch(parseBranch(req.body)) }); }
  catch (error) { sendBranchError(res, error); }
});

authRouter.put("/branches/:id", ...adminOnly, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ message: "El identificador de sucursal no es válido." }); return; }
  try { res.json({ branch: await updateBranch(id, { ...parseBranch(req.body), isActive: req.body.isActive !== false }) }); }
  catch (error) { sendBranchError(res, error); }
});

authRouter.delete("/branches/:id", ...adminOnly, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ message: "El identificador de sucursal no es válido." }); return; }
  try { await deleteBranch(id); res.status(204).end(); }
  catch (error) { sendBranchError(res, error); }
});

authRouter.get("/public/branches", async (_req, res) => {
  try {
    const [rows] = await getDbPool().query<import("mysql2").RowDataPacket[]>("SELECT id, name, latitude, longitude, geofence_radius_meters AS geofenceRadiusMeters FROM branches WHERE is_active = TRUE ORDER BY name");
    res.json({ branches: rows.map((row) => ({ id: Number(row.id), name: String(row.name), latitude: Number(row.latitude), longitude: Number(row.longitude), geofenceRadiusMeters: Number(row.geofenceRadiusMeters) })) });
  } catch (error) { sendBranchError(res, error); }
});

function parseManagedUser(body: Record<string, unknown>): ManagedUserInput {
  const allowedRoles = ["ADMIN", "MANAGER", "EMPLOYEE"] as const;
  const role = typeof body.role === "string" && allowedRoles.includes(body.role as (typeof allowedRoles)[number])
    ? (body.role as ManagedUserInput["role"])
    : "" as ManagedUserInput["role"];
  const rawBranchId = body.branchId;
  const branchId = rawBranchId === null || rawBranchId === "" || rawBranchId === undefined
    ? null
    : Number(rawBranchId);
  return {
    employeeCode: typeof body.employeeCode === "string" ? body.employeeCode : "",
    fullName: typeof body.fullName === "string" ? body.fullName : "",
    email: typeof body.email === "string" ? body.email : "",
    ...(typeof body.password === "string" && body.password ? { password: body.password } : {}),
    ...(typeof body.pin === "string" && body.pin ? { pin: body.pin } : {}),
    role,
    branchId,
    schedules: Array.isArray(body.schedules)
      ? body.schedules.map((value) => {
          const schedule = typeof value === "object" && value !== null
            ? value as Record<string, unknown>
            : {};
          return {
            branchId: Number(schedule.branchId),
            dayOfWeek: Number(schedule.dayOfWeek),
            shiftName: typeof schedule.shiftName === "string" ? schedule.shiftName : "",
            scheduledStartTime: typeof schedule.scheduledStartTime === "string" ? schedule.scheduledStartTime : "",
            scheduledEndTime: typeof schedule.scheduledEndTime === "string" ? schedule.scheduledEndTime : "",
            gracePeriodMinutes: Number(schedule.gracePeriodMinutes),
          };
        })
      : [],
    dateSchedules: Array.isArray(body.dateSchedules)
      ? body.dateSchedules.map((value) => {
          const schedule = typeof value === "object" && value !== null
            ? value as Record<string, unknown>
            : {};
          return {
            branchId: Number(schedule.branchId),
            workDate: typeof schedule.workDate === "string" ? schedule.workDate : "",
            shiftName: typeof schedule.shiftName === "string" ? schedule.shiftName : "",
            scheduledStartTime: typeof schedule.scheduledStartTime === "string" ? schedule.scheduledStartTime : "",
            scheduledEndTime: typeof schedule.scheduledEndTime === "string" ? schedule.scheduledEndTime : "",
            gracePeriodMinutes: Number(schedule.gracePeriodMinutes),
          };
        })
      : [],
  };
}

function sendUserError(res: Response, error: unknown, operation: string): void {
  const message = error instanceof Error ? error.message : "No se ha podido guardar la cuenta.";
  if (/no puedes|no existe|no se puede|obligatorios|válid|contraseña|PIN|selecciona|centro de trabajo|turno|horario|traslapar|sucursal|fecha/i.test(message)) {
    res.status(400).json({ message });
    return;
  }
  if (hasErrorCode(error, "ER_DUP_ENTRY")) {
    res.status(409).json({ message: "Ya existe una cuenta con ese correo, código de empleado o PIN de terminal." });
    return;
  }
  console.error("[AUTH] No se pudo guardar la cuenta.", {
    operation,
    name: error instanceof Error ? error.name : typeof error,
    code: getErrorCode(error),
    errno: getErrorNumber(error),
    sqlState: getSqlState(error),
  });
  res.status(500).json({ message: "No se ha podido guardar la cuenta." });
}

function parseBranch(body: Record<string, unknown>): BranchInput {
  return {
    name: typeof body.name === "string" ? body.name : "",
    address: typeof body.address === "string" ? body.address : "",
    latitude: Number(body.latitude), longitude: Number(body.longitude),
    geofenceRadiusMeters: Number(body.geofenceRadiusMeters),
    timezone: typeof body.timezone === "string" ? body.timezone : "America/Mexico_City",
  };
}

function sendBranchError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : "No se ha podido guardar la sucursal.";
  if (/obligatorios|ubicación|radio|zona horaria|no existe/i.test(message)) {
    res.status(400).json({ message });
    return;
  }
  if (hasErrorCode(error, "ER_DUP_ENTRY")) {
    res.status(409).json({ message: "Ya existe una sucursal con ese nombre." });
    return;
  }
  console.error("[BRANCH] No se pudo completar la operación.");
  res.status(500).json({ message: "No se ha podido completar la operación con la sucursal." });
}

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function getErrorNumber(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("errno" in error)) return undefined;
  return typeof error.errno === "number" ? error.errno : undefined;
}

function getSqlState(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("sqlState" in error)) return undefined;
  return typeof error.sqlState === "string" ? error.sqlState : undefined;
}
