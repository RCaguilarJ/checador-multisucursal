import { useEffect, useState } from "react";
import { useCamera } from "../../hooks/useCamera.js";
import { useGeolocation } from "../../hooks/useGeolocation.js";

export interface BranchOption {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
}

const DEFAULT_BRANCHES: BranchOption[] = [];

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
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function EmployeeCheckView({
  user,
}: {
  user: { id: number; fullName: string; employeeCode: string; branchId: number | null };
}) {
  const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";

  const [selectedBranchId, setSelectedBranchId] = useState<number>(user.branchId ?? 1);
  const [branches, setBranches] = useState<BranchOption[]>(DEFAULT_BRANCHES);
  const [branchesError, setBranchesError] = useState("");
  const [submittingType, setSubmittingType] = useState<"check-in" | "check-out" | null>(
    null
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const camera = useCamera();
  const geo = useGeolocation(true);

  const selectedBranch = branches.find((b) => b.id === (user.branchId ?? selectedBranchId)) || branches[0];

  useEffect(() => {
    void camera.startCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetch(`${apiUrl}/api/v1/auth/public/branches`).then(response => response.json()).then(data => {
      if (!Array.isArray(data.branches)) return;
      setBranches(data.branches);
      if (user.branchId === null && data.branches.length && !data.branches.some((branch: BranchOption) => branch.id === selectedBranchId)) setSelectedBranchId(data.branches[0].id);
    }).catch(() => setBranchesError("No se han podido cargar las sucursales."));
  }, [apiUrl, user.branchId]);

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
    setFeedback(null);

    const currentGeo = geo.position ?? (await geo.refreshLocation());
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

    const fileToSend = camera.photoFile ?? (await camera.capturePhoto());
    if (!fileToSend) {
      setFeedback({
        type: "error",
        message: "Debes hacerte una foto en directo con la cámara frontal.",
      });
      return;
    }

    setSubmittingType(action);
    try {
      const formData = new FormData();
      formData.append("branchId", String(user.branchId ?? selectedBranch.id));
      formData.append("latitude", String(currentGeo.latitude));
      formData.append("longitude", String(currentGeo.longitude));
      formData.append("accuracyMeters", String(currentGeo.accuracyMeters));
      formData.append("deviceInfo", navigator.userAgent.slice(0, 200));
      formData.append("photo", fileToSend, fileToSend.name);

      const token = localStorage.getItem("token") || "";
      const response = await fetch(`${apiUrl}/api/v1/attendance/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Error al registrar asistencia.");
      }

      setFeedback({
        type: "success",
        message: `${
          action === "check-in" ? "Entrada" : "Salida"
        } registrada. Hora del servidor: ${data.serverTime ?? "correcta"} · Código: ${String(
          data.integrityHash || ""
        ).slice(0, 12)}...`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err instanceof Error ? err.message : "No se ha podido conectar con el servidor.",
      });
    } finally {
      setSubmittingType(null);
    }
  };

  return (
    <section className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs text-slate-400">Empleado</p>
          <h2 className="text-base font-bold text-white">{user.fullName} · {user.employeeCode}</h2>
        </div>
        {user.branchId === null && <select
          value={selectedBranchId}
          onChange={(e) => setSelectedBranchId(Number(e.target.value))}
          className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
        >
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>}
      </div>

      {/* Estado de ubicación y zona de fichaje */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs text-slate-400">
            {selectedBranch ? `Zona de fichaje · ${selectedBranch.name} (radio: ${selectedBranch.geofenceRadiusMeters} m)` : "Cargando sucursales…"}
          </p>
          {branchesError && <p className="text-xs text-rose-400">{branchesError}</p>}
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
              {distanceMeters} m (margen de error: ±{geo.position.accuracyMeters} m)
            </p>
          )}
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
          disabled={submittingType !== null}
          onClick={() => void handleAttendanceSubmit("check-in")}
          className="py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition cursor-pointer"
        >
          {submittingType === "check-in" ? "Enviando…" : "Registrar entrada"}
        </button>
        <button
          type="button"
          disabled={submittingType !== null}
          onClick={() => void handleAttendanceSubmit("check-out")}
          className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-semibold text-sm border border-slate-700 transition cursor-pointer"
        >
          {submittingType === "check-out" ? "Enviando…" : "Registrar salida"}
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
  );
}









