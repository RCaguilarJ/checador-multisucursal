import { Router, type Request, type Response } from "express";
import { formatDateInTimeZone } from "../../utils/timezone.js";
import multer from "multer";
import {
  AttendanceValidationError,
  listAttendanceRecords,
  listEmployeeAttendanceHistory,
  listWeeklyScheduledShifts,
  listWeeklyAttendanceRecords,
  processCheckIn,
  processCheckOut,
  resolveAttendancePhotoPath,
  type CheckInInput,
  type CheckOutInput,
} from "./attendance.service.js";
import { allowRoles, requireAuth } from "../auth/auth.middleware.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // Máximo 5 MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === "image/jpeg" || file.mimetype === "image/png") {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
});

export const attendanceRouter = Router();

const uploadAttendancePhoto = upload.single("photo");
const adminOnly = [requireAuth, allowRoles("ADMIN")];

export function parseEmployeeIdFilter(value: unknown): number | null {
  if (value === undefined || value === "all") return null;
  if (typeof value !== "string") {
    throw new Error("El empleado consultado no es válido.");
  }
  const employeeId = Number(value);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw new Error("El empleado consultado no es válido.");
  }
  return employeeId;
}

attendanceRouter.get("/records", ...adminOnly, async (req: Request, res: Response) => {
  const workDate = typeof req.query.date === "string"
    ? req.query.date
    : formatDateInTimeZone(new Date(), "America/Mexico_City");
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(workDate)
    ? new Date(`${workDate}T00:00:00.000Z`)
    : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== workDate) {
    res.status(400).json({ message: "La fecha consultada no es válida." });
    return;
  }

  try {
    res.json({ records: await listAttendanceRecords(workDate) });
  } catch {
    console.error("[ATTENDANCE] No se pudieron cargar los registros de asistencia.");
    res.status(500).json({ message: "No se pudieron cargar los registros de asistencia." });
  }
});

attendanceRouter.get("/consultations/weekly", ...adminOnly, async (req: Request, res: Response) => {
  const weekStart = typeof req.query.weekStart === "string" ? req.query.weekStart : "";
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(weekStart)
    ? new Date(`${weekStart}T00:00:00.000Z`)
    : null;
  if (
    !parsedDate
    || Number.isNaN(parsedDate.getTime())
    || parsedDate.toISOString().slice(0, 10) !== weekStart
    || parsedDate.getUTCDay() !== 1
  ) {
    res.status(400).json({ message: "La fecha inicial debe ser un lunes válido." });
    return;
  }

  let employeeId: number | null;
  try {
    employeeId = parseEmployeeIdFilter(req.query.employeeId);
  } catch (error) {
    res.status(400).json({
      message: error instanceof Error ? error.message : "El empleado consultado no es válido.",
    });
    return;
  }

  try {
    const records = await listWeeklyAttendanceRecords(weekStart, employeeId);
    const scheduledShifts = await listWeeklyScheduledShifts(weekStart, employeeId, records);
    res.json({ records, scheduledShifts });
  } catch {
    console.error("[ATTENDANCE] No se pudo cargar la consulta semanal.");
    res.status(500).json({ message: "No se pudo cargar la consulta semanal." });
  }
});

attendanceRouter.get("/consultations/history", ...adminOnly, async (req: Request, res: Response) => {
  const employeeId = typeof req.query.employeeId === "string" ? Number(req.query.employeeId) : 0;
  const page = typeof req.query.page === "string" ? Number(req.query.page) : 1;
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    res.status(400).json({ message: "Selecciona un empleado válido para consultar su historial." });
    return;
  }
  if (!Number.isInteger(page) || page <= 0 || page > 100_000) {
    res.status(400).json({ message: "El número de página no es válido." });
    return;
  }

  try {
    res.json(await listEmployeeAttendanceHistory(employeeId, page, 100));
  } catch {
    console.error("[ATTENDANCE] No se pudo cargar el historial del empleado.");
    res.status(500).json({ message: "No se pudo cargar el historial del empleado." });
  }
});

attendanceRouter.get("/records/:id/photo", ...adminOnly, async (req: Request, res: Response) => {
  const attendanceLogId = Number(req.params.id);
  if (!Number.isInteger(attendanceLogId) || attendanceLogId <= 0) {
    res.status(400).json({ message: "El identificador del registro no es válido." });
    return;
  }

  try {
    const photoPath = await resolveAttendancePhotoPath(attendanceLogId);
    if (!photoPath) {
      res.status(404).json({ message: "No hay fotografía para este registro." });
      return;
    }

    res.sendFile(photoPath, { headers: { "Cache-Control": "private, no-store" } }, (error) => {
      if (!error) return;
      const errorCode = "code" in error ? error.code : undefined;
      if (errorCode === "ENOENT") {
        if (!res.headersSent) res.status(404).json({ message: "La fotografía ya no está disponible." });
        return;
      }
      console.error("[ATTENDANCE] No se pudo recuperar una fotografía de asistencia.");
      if (!res.headersSent) res.status(500).json({ message: "No se pudo recuperar la fotografía." });
    });
  } catch {
    console.error("[ATTENDANCE] No se pudo recuperar una fotografía de asistencia.");
    res.status(500).json({ message: "No se pudo recuperar la fotografía." });
  }
});

attendanceRouter.post(
  "/check-in",
  requireAuth,
  allowRoles("EMPLOYEE"),
  uploadAttendancePhoto,
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({
          message:
            "La fotografía en vivo es obligatoria y debe ser JPEG o PNG (máx. 5 MB).",
        });
        return;
      }

      const branchId = Number(req.body.branchId);
      const latitude = Number(req.body.latitude);
      const longitude = Number(req.body.longitude);

      if (
        !Number.isFinite(branchId) ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
      ) {
        res
          .status(400)
          .json({ message: "Sucursal o coordenadas GPS inválidas." });
        return;
      }

      const parsedAccuracy =
        req.body.accuracyMeters !== undefined && req.body.accuracyMeters !== ""
          ? Number(req.body.accuracyMeters)
          : undefined;
      const parsedDeviceInfo =
        typeof req.body.deviceInfo === "string" &&
        req.body.deviceInfo.trim() !== ""
          ? req.body.deviceInfo.trim()
          : undefined;

      const payload: CheckInInput = {
        userId: req.authUser!.id,
        branchId,
        latitude,
        longitude,
        photoBuffer: req.file.buffer,
        originalFileName: req.file.originalname,
        ...(parsedAccuracy !== undefined && Number.isFinite(parsedAccuracy)
          ? { accuracyMeters: parsedAccuracy }
          : {}),
        ...(parsedDeviceInfo !== undefined
          ? { deviceInfo: parsedDeviceInfo }
          : {}),
      };

      const result = await processCheckIn(payload);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const isExpectedValidationError = error instanceof AttendanceValidationError
        || /usuario no encontrado|sesión no corresponde|aviso de privacidad|coordenadas GPS|sucursal no encontrada|solo puedes registrar|entrada abierta/i.test(message);
      if (isExpectedValidationError) {
        res.status(400).json({ message });
        return;
      }
      const errorCode = error && typeof error === "object" && "code" in error ? error.code : undefined;
      console.error("[ATTENDANCE] No se pudo registrar la entrada.", {
        name: error instanceof Error ? error.name : typeof error,
        code: typeof errorCode === "string" && /^[A-Z0-9_]+$/i.test(errorCode) ? errorCode : undefined,
      });
      res.status(500).json({ message: "No se ha podido registrar la entrada." });
    }
  }
);

attendanceRouter.post(
  "/check-out",
  requireAuth,
  allowRoles("EMPLOYEE"),
  uploadAttendancePhoto,
  async (req: Request, res: Response) => {
    try {
      const latitude = Number(req.body.latitude);
      const longitude = Number(req.body.longitude);

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        res.status(400).json({ message: "Coordenadas GPS inválidas." });
        return;
      }

      const payload: CheckOutInput = {
        userId: req.authUser!.id,
        latitude,
        longitude,
      };

      const result = await processCheckOut(payload);
      res.status(200).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const isExpectedValidationError = error instanceof AttendanceValidationError
        || /usuario no encontrado|sesión no corresponde|aviso de privacidad|coordenadas GPS|no hay una entrada abierta|solo puedes registrar|no se encontró la sucursal|entrada ya fue cerrada/i.test(message);
      if (isExpectedValidationError) {
        res.status(400).json({ message });
        return;
      }
      const errorCode = error && typeof error === "object" && "code" in error ? error.code : undefined;
      console.error("[ATTENDANCE] No se pudo registrar la salida.", {
        name: error instanceof Error ? error.name : typeof error,
        code: typeof errorCode === "string" && /^[A-Z0-9_]+$/i.test(errorCode) ? errorCode : undefined,
      });
      res.status(500).json({ message: "No se ha podido registrar la salida." });
    }
  }
);

