import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { Request, Response, NextFunction } from "express";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attendanceRouter } from "./modules/attendance/attendance.routes.js";
import { authRouter } from "./modules/auth/auth.controller.js";

const frontendDistPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../frontend/dist");
const frontendIndexPath = resolve(frontendDistPath, "index.html");

const app = express();
app.set("trust proxy", 1);

const isProduction = process.env.NODE_ENV === "production";
const allowedOrigins = new Set(
  [
    process.env.FRONTEND_URL,
    ...(!isProduction ? [...(process.env.CORS_ORIGINS || "").split(","), "http://localhost:3000"] : []),
  ].map((origin) => origin?.trim().replace(/\/$/, "")).filter((origin): origin is string => Boolean(origin))
);

// CORS debe ejecutarse antes de Helmet, el limitador y las rutas para que
// tanto el preflight OPTIONS como los errores de la API incluyan las cabeceras.
const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin.replace(/\/$/, ""))) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
});

app.use(corsMiddleware);
app.options("/{*path}", corsMiddleware);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      connectSrc: ["'self'", "https://nominatim.openstreetmap.org"],
      imgSrc: ["'self'", "data:", "blob:", "https://*.tile.openstreetmap.org"],
    },
  },
}));

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok" });
});

app.use(express.json({ limit: "1mb" }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiadas peticiones, intenta más tarde." },
});

app.use("/api", apiLimiter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/attendance", attendanceRouter);

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    timestampServer: new Date().toISOString(),
  });
});

app.use(express.static(frontendDistPath, { index: false }));

function sendFrontend(_req: Request, res: Response, next: NextFunction): void {
  res.sendFile(frontendIndexPath, (error) => {
    if (error) next(error);
  });
}

app.get("/", sendFrontend);
app.get("/{*path}", (req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/api" || req.path.startsWith("/api/")) {
    next();
    return;
  }
  sendFrontend(req, res, next);
});

app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/api" || req.path.startsWith("/api/")) {
    res.status(404).json({ message: "Ruta de API no encontrada." });
    return;
  }
  next();
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[ERROR] Error interno del servidor.");
  res.status(500).json({ message: "Error interno del servidor" });
});

export default app;


