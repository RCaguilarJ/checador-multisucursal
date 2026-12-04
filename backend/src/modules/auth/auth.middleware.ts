import type { NextFunction, Request, Response } from "express";
import { getUserById } from "./auth.service.js";
import { verifyToken, type AuthUser, type UserRole } from "./auth.service.js";

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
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
    req.authUser = user;
    next();
  } catch {
    res.status(401).json({ message: "La sesión ha caducado. Inicia sesión de nuevo." });
  }
}

export function allowRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser || !roles.includes(req.authUser.role)) {
      res.status(403).json({ message: "No tienes permiso para acceder a esta función." });
      return;
    }
    next();
  };
}

