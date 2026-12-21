import { Router, type Request, type Response } from "express";
import { formatDateInTimeZone } from "../../utils/timezone.js";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import {
  AttendanceValidationError,
  correctAttendanceLog,
  listAttendanceAuditHistory,
  listAttendanceRecords,
  listEligibleBranches,
  listEmployeeAttendanceHistory,
  listWeeklyScheduledShifts,
  listWeeklyAttendanceRecords,
  processCheckIn,
  processCheckOut,
  resolveAttendancePhotoPath,
  type AttendanceRecord,
  type CheckInInput,
  type CheckOutInput,
} from "./attendance.service.js";
import { allowRoles, requireAuth } from "../auth/auth.middleware.js";
import { resolveEmployeeIdByKioskPin } from "../auth/auth.service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // Máximo 5 MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === "image/jpeg") {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
});

export const attendanceRouter = Router();

const uploadAttendancePhoto = upload.single("photo");
const adminOnly = [requireAuth, allowRoles("ADMIN")];
const kioskPinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiados intentos de PIN. Espera 15 minutos e inténtalo de nuevo." },
});

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ER_DUP_ENTRY";
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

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
  } catch (error) {
    console.error("[ATTENDANCE] No se pudieron cargar los registros de asistencia.", {
      name: error instanceof Error ? error.name : typeof error,
      code: getErrorCode(error),
    });
    res.status(500).json({ message: "No se pudieron cargar los registros de asistencia." });
  }
});

attendanceRouter.get("/eligible-branches", requireAuth, allowRoles("EMPLOYEE"), async (req, res) => {
  try {
    res.json({ branches: await listEligibleBranches(req.authUser!.id) });
  } catch (error) {
    console.error("[ATTENDANCE] No se pudieron cargar las sucursales programadas.", {
      name: error instanceof Error ? error.name : typeof error,
      code: getErrorCode(error),
    });
    res.status(500).json({ message: "No se pudieron cargar tus sucursales programadas." });
  }
});

attendanceRouter.get("/manager/records", requireAuth, allowRoles("MANAGER"), async (req, res) => {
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
  const branchId = req.authUser?.branchId;
  if (!branchId) {
    res.status(403).json({ message: "La cuenta de encargado no tiene una sucursal asignada." });
    return;
  }
  try {
    res.json({ records: await listAttendanceRecords(workDate, branchId) });
  } catch {
    console.error("[ATTENDANCE] No se pudieron cargar las asistencias de la sucursal del encargado.");
    res.status(500).json({ message: "No se pudieron cargar los registros de esta sucursal." });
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
  } catch (error) {
    console.error("[ATTENDANCE] No se pudo cargar la consulta semanal.", {
      name: error instanceof Error ? error.name : typeof error,
      code: getErrorCode(error),
    });
    res.status(500).json({ message: "No se pudo cargar la consulta semanal." });
  }
});

attendanceRouter.get("/consultations/export", ...adminOnly, async (req: Request, res: Response) => {
  const view = req.query.view;
  let records: AttendanceRecord[];
  let fileName: string;
  try {
    if (view === "weekly") {
      const weekStart = typeof req.query.weekStart === "string" ? req.query.weekStart : "";
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(weekStart)
        ? new Date(`${weekStart}T00:00:00.000Z`)
        : null;
      if (!parsedDate || Number.isNaN(parsedDate.getTime())
        || parsedDate.toISOString().slice(0, 10) !== weekStart
        || parsedDate.getUTCDay() !== 1) {
        res.status(400).json({ message: "La fecha inicial debe ser un lunes válido." });
        return;
      }
      const employeeId = parseEmployeeIdFilter(req.query.employeeId);
      records = await listWeeklyAttendanceRecords(weekStart, employeeId);
      fileName = `asistencia-semanal-${weekStart}.csv`;
    } else if (view === "history") {
      const employeeId = typeof req.query.employeeId === "string" ? Number(req.query.employeeId) : 0;
      if (!Number.isInteger(employeeId) || employeeId <= 0) {
        res.status(400).json({ message: "Selecciona un empleado válido para exportar su historial." });
        return;
      }
      records = (await listEmployeeAttendanceHistory(employeeId, 1, 100_000)).records;
      fileName = `historial-empleado-${employeeId}.csv`;
    } else {
      res.status(400).json({ message: "Selecciona una consulta semanal o un historial válido." });
      return;
    }

    const header = [
      "Fecha", "Empleado", "Código", "Correo", "Sucursal", "Entrada", "Salida",
      "Turno desde", "Turno hasta", "Tolerancia (min)", "Minutos trabajados", "Minutos de retraso",
      "Minutos extra", "Huella de integridad",
    ];
    const csvCell = (value: string | number | null): string => {
      const text = value === null ? "" : String(value);
      const protectedText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${protectedText.replace(/"/g, '""')}"`;
    };
    const lines = [
      header.map(csvCell).join(","),
      ...records.map((record) => [
        record.workDate,
        record.employeeName,
        record.employeeCode,
        record.email,
        record.branchName,
        record.checkInTime,
        record.checkOutTime,
        record.scheduledStartTime,
        record.scheduledEndTime,
        record.gracePeriodMinutes,
        record.workMinutes,
        record.lateMinutes,
        record.overtimeMinutes,
        record.integrityHash,
      ].map(csvCell).join(",")),
    ];
    res.status(200)
      .type("text/csv; charset=utf-8")
      .setHeader("Content-Disposition", `attachment; filename="${fileName}"`)
      .send(`\uFEFF${lines.join("\r\n")}`);
  } catch (error) {
    if (error instanceof Error && /empleado consultado/.test(error.message)) {
      res.status(400).json({ message: error.message });
      return;
    }
    console.error("[ATTENDANCE] No se pudo exportar la consulta.");
    res.status(500).json({ message: "No se pudo exportar la consulta de asistencia." });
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

  const photoType = req.query.type === undefined || req.query.type === "check-in"
    ? "check-in"
    : req.query.type === "check-out"
      ? "check-out"
      : null;
  if (!photoType) {
    res.status(400).json({ message: "El tipo de evidencia no es válido." });
    return;
  }

  try {
    const photoPath = await resolveAttendancePhotoPath(attendanceLogId, photoType);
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

attendanceRouter.put("/records/:id/correction", ...adminOnly, async (req: Request, res: Response) => {
  const attendanceLogId = Number(req.params.id);
  if (!Number.isInteger(attendanceLogId) || attendanceLogId <= 0) {
    res.status(400).json({ message: "El identificador del registro no es válido." });
    return;
  }
  const checkInAt = req.body.checkInAt;
  const checkOutAt = req.body.checkOutAt;
  const reason = typeof req.body.reason === "string" ? req.body.reason : "";
  if (
    (checkInAt !== undefined && typeof checkInAt !== "string")
    || (checkOutAt !== undefined && checkOutAt !== null && typeof checkOutAt !== "string")
  ) {
    res.status(400).json({ message: "Las horas de corrección no son válidas." });
    return;
  }
  try {
    await correctAttendanceLog(attendanceLogId, req.authUser!.id, {
      ...(typeof checkInAt === "string" ? { checkInAt } : {}),
      ...(checkOutAt === null || typeof checkOutAt === "string" ? { checkOutAt } : {}),
      reason,
    });
    res.json({ corrected: true });
  } catch (error) {
    if (error instanceof AttendanceValidationError) {
      res.status(400).json({ message: error.message });
      return;
    }
    console.error("[ATTENDANCE] No se pudo guardar una corrección.");
    res.status(500).json({ message: "No se pudo guardar la corrección del registro." });
  }
});

attendanceRouter.get("/records/:id/audit", ...adminOnly, async (req: Request, res: Response) => {
  const attendanceLogId = Number(req.params.id);
  if (!Number.isInteger(attendanceLogId) || attendanceLogId <= 0) {
    res.status(400).json({ message: "El identificador del registro no es válido." });
    return;
  }
  try {
    res.json({ history: await listAttendanceAuditHistory(attendanceLogId) });
  } catch {
    console.error("[ATTENDANCE] No se pudo cargar el historial de correcciones.");
    res.status(500).json({ message: "No se pudo cargar el historial de correcciones." });
  }
});

for (const action of ["check-in", "check-out"] as const) {
  attendanceRouter.post(
    `/kiosk/${action}`,
    kioskPinLimiter,
    uploadAttendancePhoto,
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({ message: "La fotografía en vivo es obligatoria y debe ser JPEG o PNG (máx. 5 MB)." });
          return;
        }
        const pin = typeof req.body.pin === "string" ? req.body.pin : "";
        const employeeId = await resolveEmployeeIdByKioskPin(pin);
        if (!employeeId) {
          res.status(401).json({ message: "El PIN no es válido." });
          return;
        }
        const latitude = Number(req.body.latitude);
        const longitude = Number(req.body.longitude);
        const branchId = Number(req.body.branchId);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isInteger(branchId) || branchId <= 0) {
          res.status(400).json({ message: "Sucursal o coordenadas GPS inválidas." });
          return;
        }
        const deviceInfo = typeof req.body.deviceInfo === "string"
          ? req.body.deviceInfo.trim().slice(0, 200)
          : undefined;
        const result = action === "check-in"
          ? await processCheckIn({
              userId: employeeId,
              branchId,
              latitude,
              longitude,
              photoBuffer: req.file.buffer,
              ...(deviceInfo ? { deviceInfo } : {}),
            })
          : await processCheckOut({
              userId: employeeId,
              latitude,
              longitude,
              photoBuffer: req.file.buffer,
              ...(deviceInfo ? { deviceInfo } : {}),
            });
        res.status(action === "check-in" ? 201 : 200).json(result);
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          res.status(409).json({ message: "Ya tienes una entrada abierta; registra la salida antes de volver a fichar." });
          return;
        }
        const message = error instanceof Error ? error.message : "";
        if (
          error instanceof AttendanceValidationError
          || /usuario no encontrado|sesión no corresponde|aviso de privacidad|coordenadas GPS|sucursal no encontrada|solo puedes registrar|entrada abierta|no tienes un turno|no hay una entrada abierta|no se encontró la sucursal|entrada ya fue cerrada/i.test(message)
        ) {
          res.status(400).json({ message });
          return;
        }
        console.error(`[ATTENDANCE] No se pudo registrar ${action} desde el kiosco.`, {
          name: error instanceof Error ? error.name : typeof error,
        });
        res.status(500).json({ message: "No se ha podido registrar la asistencia desde el kiosco." });
      }
    }
  );
}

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
      if (isDuplicateKeyError(error)) {
        res.status(409).json({ message: "Ya tienes una entrada abierta; registra la salida antes de volver a fichar." });
        return;
      }
      const message = error instanceof Error ? error.message : "";
      const isExpectedValidationError = error instanceof AttendanceValidationError
        || /usuario no encontrado|sesión no corresponde|aviso de privacidad|coordenadas GPS|sucursal no encontrada|solo puedes registrar|entrada abierta|no tienes un turno/i.test(message);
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
      if (!req.file) {
        res.status(400).json({ message: "La fotografía en vivo es obligatoria y debe ser JPEG o PNG (máx. 5 MB)." });
        return;
      }

      const payload: CheckOutInput = {
        userId: req.authUser!.id,
        latitude,
        longitude,
        photoBuffer: req.file.buffer,
        ...(typeof req.body.deviceInfo === "string" && req.body.deviceInfo.trim()
          ? { deviceInfo: req.body.deviceInfo.trim().slice(0, 200) }
          : {}),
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

