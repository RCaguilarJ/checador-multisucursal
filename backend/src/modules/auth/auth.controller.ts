import { Router, type Request, type Response } from "express";
import { createBranch, createManagedUser, deleteBranch, deleteManagedUser, getUserById, listActiveBranches, listBranches, listManagedUsers, login, updateBranch, updateManagedUser, verifyToken, type BranchInput, type ManagedUserInput } from "./auth.service.js";
import { allowRoles, requireAuth } from "./auth.middleware.js";
import { getDbPool } from "../../config/database.js";

export const authRouter = Router();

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
    const message = error instanceof Error ? error.message : "No se ha podido iniciar sesión.";
    const status = message.startsWith("El correo") ? 401 : 500;
    res.status(status).json({ message });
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
  } catch (error) {
    console.error("[AUTH] No se pudieron cargar las cuentas:", error);
    res.status(500).json({ message: "No se pudieron cargar las cuentas de acceso." });
  }
});

authRouter.post("/users", ...adminOnly, async (req: Request, res: Response) => {
  try {
    const user = await createManagedUser(parseManagedUser(req.body));
    res.status(201).json({ user });
  } catch (error) {
    sendUserError(res, error);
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
    sendUserError(res, error);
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
    sendUserError(res, error);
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
    role,
    branchId,
  };
}

function sendUserError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : "No se ha podido guardar la cuenta.";
  const status = /no puedes|no existe|no se puede|obligatorios|válido|contraseña|selecciona|centro de trabajo/i.test(message)
    ? 400
    : 409;
  res.status(status).json({ message });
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
  res.status(/obligatorios|ubicación|radio|zona horaria|no existe/i.test(message) ? 400 : 500).json({ message });
}
