import { Router, type Request, type Response } from "express";
import multer from "multer";
import {
  AttendanceValidationError,
  processCheckIn,
  processCheckOut,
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

