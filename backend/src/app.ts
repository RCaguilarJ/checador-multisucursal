import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { Request, Response, NextFunction } from "express";
import { attendanceRouter } from "./modules/attendance/attendance.routes.js";
import { authRouter } from "./modules/auth/auth.controller.js";



const app = express();

const isProduction = process.env.NODE_ENV === "production";
const allowedOrigins = new Set(
  [
    process.env.FRONTEND_URL,
    ...(!isProduction ? [...(process.env.CORS_ORIGINS || "").split(","), "http://localhost:3000"] : []),
  ].map((origin) => origin?.trim().replace(/\/$/, "")).filter((origin): origin is string => Boolean(origin))
);

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin.replace(/\/$/, ""))) {
        callback(null, true);
        return;
      }
      callback(new Error("Origen no permitido por CORS."));
    },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 204,
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiadas peticiones, intenta más tarde." },
});

app.use("/api", apiLimiter);
app.use(express.json({ limit: "1mb" }));
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/attendance", attendanceRouter);

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok" });
});

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    timestampServer: new Date().toISOString(),
  });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err.message === "Origen no permitido por CORS.") {
    res.status(403).json({ message: "Origen no permitido." });
    return;
  }
  console.error("[ERROR] Error interno del servidor.");
  res.status(500).json({ message: "Error interno del servidor" });
});

export default app;


