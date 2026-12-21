import { useEffect, useState } from "react";
import { useCamera } from "../../hooks/useCamera.js";
import { useGeolocation } from "../../hooks/useGeolocation.js";
import { apiEndpoint } from "../../config/api";

export interface BranchOption {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
}

const DEFAULT_BRANCHES: BranchOption[] = [];

function isBranchOption(value: unknown): value is BranchOption {
  if (typeof value !== "object" || value === null) return false;
  const branch = value as Record<string, unknown>;
  return Number.isInteger(branch.id)
    && typeof branch.name === "string"
    && typeof branch.latitude === "number"
    && Number.isFinite(branch.latitude)
    && typeof branch.longitude === "number"
    && Number.isFinite(branch.longitude)
    && typeof branch.geofenceRadiusMeters === "number"
    && Number.isFinite(branch.geofenceRadiusMeters);
}

function estimateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function EmployeeCheckView({
  user,
  onLogout,
}: {
  user: { id: number; fullName: string; employeeCode: string; branchId: number | null; privacyNoticeAccepted: boolean };
  onLogout: () => void;
}) {
  const [branches, setBranches] = useState<BranchOption[]>(DEFAULT_BRANCHES);
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [branchesError, setBranchesError] = useState("");
  const [branchesRetryCount, setBranchesRetryCount] = useState(0);
  const [privacyAccepted, setPrivacyAccepted] = useState(user.privacyNoticeAccepted);
  const [privacyChecked, setPrivacyChecked] = useState(false);
  const [privacySubmitting, setPrivacySubmitting] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const [submittingType, setSubmittingType] = useState<"check-in" | "check-out" | null>(
    null
  );
  const [processingAttendance, setProcessingAttendance] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const camera = useCamera();
  const geo = useGeolocation(false);
  const startCamera = camera.startCamera;
  const stopCamera = camera.stopCamera;
  const refreshLocation = geo.refreshLocation;

  const selectedBranch = branches[0];

  useEffect(() => {
    if (privacyAccepted) {
      void startCamera();
      void refreshLocation();
    }
  }, [privacyAccepted, refreshLocation, startCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const acceptPrivacyNotice = async () => {
    if (!privacyChecked || privacySubmitting) return;
    setPrivacyError("");
    setPrivacySubmitting(true);
    try {
      const token = localStorage.getItem("token") || "";
      const response = await fetch(apiEndpoint("/api/v1/auth/privacy-notice/accept"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "No se ha podido guardar la aceptación.");
      setPrivacyAccepted(true);
    } catch (error) {
      setPrivacyError(error instanceof Error ? error.message : "No se ha podido guardar la aceptación.");
    } finally {
      setPrivacySubmitting(false);
    }
  };

  useEffect(() => {
    const token = localStorage.getItem("token") || "";
    const controller = new AbortController();
    let disposed = false;
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    setBranchesLoading(true);
    setBranchesError("");

    void Promise.resolve().then(() => fetch(apiEndpoint("/api/v1/attendance/eligible-branches"), {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })).then(async (response) => {
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) throw new Error("Tu sesión expiró. Inicia sesión de nuevo.");
        if (response.status === 403) throw new Error("Tu cuenta no tiene acceso a las sucursales programadas. Contacta a Administración.");
        if (response.status >= 500) throw new Error("El servidor no pudo consultar tus sucursales. Intenta de nuevo; si continúa, contacta a Administración.");
        const message = typeof data === "object" && data !== null && "message" in data && typeof data.message === "string"
          ? data.message
          : "No se pudieron consultar tus sucursales.";
        throw new Error(message);
      }
      if (typeof data !== "object" || data === null || !("branches" in data) || !Array.isArray(data.branches)) {
        throw new Error("El servidor devolvió una respuesta de sucursales no válida.");
      }
      const eligibleBranches: unknown[] = data.branches;
      if (!eligibleBranches.every(isBranchOption)) {
        throw new Error("El servidor devolvió datos de sucursal no válidos.");
      }
      setBranches(eligibleBranches);
    }).catch((error: unknown) => {
      if (disposed) return;
      if (controller.signal.aborted) {
        setBranchesError("La consulta de sucursales tardó demasiado. Intenta de nuevo.");
      } else if (error instanceof TypeError) {
        setBranchesError("No se pudo conectar con el servidor. Verifica tu conexión e inténtalo de nuevo.");
      } else {
        setBranchesError(error instanceof Error ? error.message : "No se pudieron consultar tus sucursales.");
      }
    }).finally(() => {
      if (!disposed) setBranchesLoading(false);
    });

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [branchesRetryCount]);

  const distanceMeters = geo.position && selectedBranch
    ? estimateDistanceMeters(
        geo.position.latitude,
        geo.position.longitude,
        selectedBranch.latitude,
        selectedBranch.longitude
      )
    : null;

  const insideGeofencePreview = !!selectedBranch && distanceMeters !== null && distanceMeters <= selectedBranch.geofenceRadiusMeters;

  const handleAttendanceSubmit = async (action: "check-in" | "check-out") => {
    if (processingAttendance) return;
    setFeedback(null);
    setProcessingAttendance(true);
    try {
      const currentGeo = await geo.refreshLocation();
      if (!currentGeo) {
        setFeedback({
          type: "error",
          message: "No se ha podido obtener tu ubicación antes de registrar la asistencia.",
        });
        return;
      }
      if (!selectedBranch) {
        setFeedback({ type: "error", message: "No hay una sucursal activa configurada." });
        return;
      }
      const currentDistance = estimateDistanceMeters(
        currentGeo.latitude,
        currentGeo.longitude,
        selectedBranch.latitude,
        selectedBranch.longitude,
      );
      if (currentDistance > selectedBranch.geofenceRadiusMeters) {
        setFeedback({
          type: "error",
          message: `El GPS te ubica a ${currentDistance.toFixed(1)} m de «${selectedBranch.name}» (radio: ${selectedBranch.geofenceRadiusMeters} m; precisión estimada: ±${currentGeo.accuracyMeters} m). Activa la ubicación precisa y vuelve a intentar dentro de la sucursal.`,
        });
        return;
      }

      const fileToSend = camera.photoFile ?? (await camera.capturePhoto());
      if (!fileToSend) {
        setFeedback({
          type: "error",
          message: "Debes hacerte una foto en directo con la cámara frontal para registrar la asistencia.",
        });
        return;
      }

      const formData = new FormData();
      formData.append("branchId", String(selectedBranch.id));
      formData.append("latitude", String(currentGeo.latitude));
      formData.append("longitude", String(currentGeo.longitude));
      formData.append("accuracyMeters", String(currentGeo.accuracyMeters));
      formData.append("deviceInfo", navigator.userAgent.slice(0, 200));
      if (fileToSend) {
        formData.append("photo", fileToSend, fileToSend.name);
      }

      const token = localStorage.getItem("token") || "";
      setSubmittingType(action);
      const response = await fetch(apiEndpoint(`/api/v1/attendance/${action}`), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : `El servidor rechazó el registro (HTTP ${response.status}).`
        );
      }

      const integritySuffix = action === "check-in"
        ? ` · Código: ${String(data.integrityHash || "").slice(0, 12)}...`
        : "";
      setFeedback({
        type: "success",
        message: `${
          action === "check-in" ? "Entrada" : "Salida"
        } registrada. Hora del servidor: ${data.serverTime ?? "correcta"}${integritySuffix}`,
      });
      setBranchesRetryCount((count) => count + 1);
      void camera.startCamera();
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err instanceof Error ? err.message : "No se ha podido conectar con el servidor.",
      });
    } finally {
      setSubmittingType(null);
      setProcessingAttendance(false);
    }
  };

  return (
    <>
    <section className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs text-slate-400">Empleado</p>
          <h2 className="text-base font-bold text-white">{user.fullName} · {user.employeeCode}</h2>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-xs text-slate-400">Sucursal asignada</p>
          <p className="max-w-40 truncate text-sm font-semibold text-slate-200">
            {branchesLoading ? "Cargando…" : selectedBranch?.name ?? (branchesError ? "No disponible" : "Sin turno hoy")}
          </p>
        </div>
      </div>

      {/* Estado de ubicación y zona de fichaje */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs text-slate-400">
            {branchesLoading
              ? "Cargando tus sucursales programadas…"
              : selectedBranch
                ? `Zona de fichaje · ${selectedBranch.name} (radio: ${selectedBranch.geofenceRadiusMeters} m)`
                : branchesError
                  ? "No se pudieron consultar tus sucursales."
                  : "No tienes una sucursal programada para hoy."}
          </p>
          {branchesError && (
            <div className="mt-1">
              <p role="alert" className="text-xs text-rose-400">{branchesError}</p>
              <button
                type="button"
                onClick={() => setBranchesRetryCount((count) => count + 1)}
                className="mt-1 text-xs text-emerald-400 underline"
              >
                Reintentar consulta
              </button>
            </div>
          )}
          {!branchesLoading && !branchesError && branches.length === 0 && (
            <p className="text-xs text-amber-300">
              Revisa con Administración que tengas un turno activo asignado para el día de hoy.
            </p>
          )}
          {!branchesError && (
            <button
              type="button"
              disabled={branchesLoading}
              onClick={() => setBranchesRetryCount((count) => count + 1)}
              className="mt-1 text-xs text-emerald-400 underline disabled:opacity-50"
            >
              Actualizar turno asignado
            </button>
          )}
          {geo.status === "locating" && (
            <p className="text-sm font-medium text-amber-300">Obteniendo ubicación…</p>
          )}
          {geo.status === "error" && (
            <p className="text-xs font-medium text-rose-400">{geo.errorMessage}</p>
          )}
          {geo.status === "ready" && geo.position && distanceMeters !== null && (
            <p
              className={`text-sm font-semibold ${
                insideGeofencePreview ? "text-emerald-400" : "text-amber-300"
              }`}
            >
              {insideGeofencePreview ? "Dentro de la zona" : "Fuera de la zona"} ·{" "}
              {distanceMeters.toFixed(1)} m (margen de error: ±{geo.position.accuracyMeters} m)
            </p>
          )}
          {geo.status === "ready" && distanceMeters !== null && selectedBranch && !insideGeofencePreview && (
            <p role="status" className="mt-1 text-xs text-amber-300">
              Para fichar, debes estar dentro del radio de {selectedBranch.geofenceRadiusMeters} m de esta sucursal.
            </p>
          )}
          {selectedBranch && <a
            href={`https://www.google.com/maps/search/?api=1&query=${selectedBranch.latitude},${selectedBranch.longitude}`}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-block text-xs text-emerald-400 underline"
          >
            Ver ubicación guardada de la sucursal
          </a>}
        </div>
        <button
          type="button"
          onClick={() => void geo.refreshLocation()}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
        >
          Actualizar ubicación
        </button>
      </div>

      {/* Cámara frontal o vista previa de la fotografía */}
      <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
        {camera.status === "captured" && camera.photoPreviewUrl ? (
          <img
            src={camera.photoPreviewUrl}
            alt="Fotografía capturada en directo"
            className="w-full h-full object-cover"
          />
        ) : (
          <video
            ref={camera.videoRef}
            playsInline
            muted
            className="w-full h-full object-cover -scale-x-100"
          />
        )}

        <canvas ref={camera.canvasRef} className="hidden" />

        {camera.status === "error" && (
          <div className="absolute inset-0 bg-slate-950/90 p-4 flex flex-col items-center justify-center text-center">
            <p className="text-xs text-rose-400">{camera.errorMessage}</p>
            <button
              type="button"
              onClick={() => void camera.startCamera()}
              className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-white cursor-pointer"
            >
              Volver a activar la cámara
            </button>
          </div>
        )}
      </div>

      {/* Controles de captura de foto */}
      <div className="flex gap-2">
        {camera.status === "captured" ? (
          <button
            type="button"
            onClick={camera.retakePhoto}
            className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer"
          >
            Hacer otra foto
          </button>
        ) : (
          <button
            type="button"
            disabled={camera.status !== "ready"}
            onClick={() => void camera.capturePhoto()}
            className="w-full py-2 px-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-xs font-bold text-white cursor-pointer"
          >
            Hacer una foto
          </button>
        )}
      </div>

      {/* Acciones para registrar la entrada o la salida */}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <button
          type="button"
          disabled={processingAttendance || !privacyAccepted || branchesLoading || !selectedBranch || Boolean(branchesError)}
          onClick={() => void handleAttendanceSubmit("check-in")}
          className="py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition cursor-pointer"
        >
          {processingAttendance && submittingType === null ? "Validando ubicación…" : submittingType === "check-in" ? "Enviando…" : "Registrar entrada"}
        </button>
        <button
          type="button"
          disabled={processingAttendance || !privacyAccepted || branchesLoading || !selectedBranch || Boolean(branchesError)}
          onClick={() => void handleAttendanceSubmit("check-out")}
          className="py-3 px-4 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold text-sm border border-red-500 transition cursor-pointer"
        >
          {processingAttendance && submittingType === null ? "Validando ubicación…" : submittingType === "check-out" ? "Enviando…" : "Registrar salida"}
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs border ${
            feedback.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/30 text-rose-300"
          }`}
        >
          {feedback.message}
        </div>
      )}
    </section>
    {!privacyAccepted && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="presentation">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="privacy-notice-title"
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-6 text-slate-100 shadow-2xl"
        >
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Versión vigente v1.0-2027</p>
          <h2 id="privacy-notice-title" className="mt-2 text-xl font-bold">Aviso de privacidad para el control de asistencia</h2>
          <div className="mt-4 space-y-3 text-sm leading-6 text-slate-300">
            <p>Para registrar y verificar la asistencia, el sistema trata tu nombre, código de empleado y centro de trabajo, además de la fecha y hora del registro.</p>
            <p>Al registrar una entrada o salida, el sistema solicita tu ubicación GPS y una fotografía en directo. Se valida que estés en la sucursal programada; las entradas además generan una huella digital SHA-256 para comprobar su integridad.</p>
            <p>Estos datos se utilizan para gestionar y verificar la asistencia, validar que el fichaje se realiza en el centro asignado y conservar la integridad de los registros. La cámara y la ubicación solo se activan después de aceptar este aviso.</p>
            <p>Para consultar el domicilio del responsable, los plazos de conservación, posibles transferencias, las opciones para limitar el uso de tus datos y los medios para ejercer tus derechos de acceso, rectificación, cancelación u oposición, solicita el aviso integral a Administración antes de aceptar.</p>
          </div>
          <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={privacyChecked}
              onChange={(event) => setPrivacyChecked(event.target.checked)}
              className="mt-1 h-4 w-4 accent-emerald-500"
            />
            <span>He leído el aviso de privacidad vigente y consiento el tratamiento descrito para registrar mi asistencia.</span>
          </label>
          {privacyError && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{privacyError}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onLogout} className="rounded-lg border border-slate-700 px-4 py-2.5 text-sm text-slate-200 hover:bg-slate-900">No acepto · Cerrar sesión</button>
            <button type="button" disabled={!privacyChecked || privacySubmitting} onClick={() => void acceptPrivacyNotice()} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40">
              {privacySubmitting ? "Guardando…" : "Aceptar y continuar"}
            </button>
          </div>
        </section>
      </div>
    )}
    </>
  );
}









