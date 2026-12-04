import { useEffect, useState } from "react";
import { useCamera } from "../../hooks/useCamera.js";
import { useGeolocation } from "../../hooks/useGeolocation.js";

type KioskBranch = { id: number; name: string };

export function KioskCheckView() {
  const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";

  const [branchId, setBranchId] = useState<number>(1);
  const [branches, setBranches] = useState<KioskBranch[]>([]);
  const [pin, setPin] = useState<string>("");
  const [action, setAction] = useState<"check-in" | "check-out">("check-in");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const camera = useCamera();
  const geo = useGeolocation(true);

  useEffect(() => {
    void camera.startCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetch(`${apiUrl}/api/v1/auth/public/branches`).then(response => response.json()).then(data => {
      if (Array.isArray(data.branches)) {
        setBranches(data.branches);
        if (data.branches.length && !data.branches.some((branch: KioskBranch) => branch.id === branchId)) setBranchId(data.branches[0].id);
      }
    }).catch(() => setStatusBanner({ ok: false, text: "No se han podido cargar las sucursales." }));
  }, [apiUrl]);

  const appendDigit = (digit: string) => {
    setStatusBanner(null);
    if (pin.length < 4) {
      setPin((prev) => prev + digit);
    }
  };

  const handleKioskSubmit = async () => {
    setStatusBanner(null);

    if (pin.length !== 4) {
      setStatusBanner({ ok: false, text: "Introduce tu código personal de 4 cifras." });
      return;
    }

    const currentGeo = geo.position ?? (await geo.refreshLocation());
    if (!currentGeo) {
      setStatusBanner({
        ok: false,
        text: "El terminal necesita una ubicación activa en el centro de trabajo.",
      });
      return;
    }

    // Comprueba que la cámara está activa antes de continuar
    if (camera.status !== "ready") {
      await camera.startCamera();
    }

    const capturedFile = await camera.capturePhoto();
    if (!capturedFile) {
      setStatusBanner({
        ok: false,
        text: "No se pudo capturar la fotografía en directo desde la tableta.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("pin", pin);
      formData.append("branchId", String(branchId));
      formData.append("mode", "KIOSK");
      formData.append("latitude", String(currentGeo.latitude));
      formData.append("longitude", String(currentGeo.longitude));
      formData.append("accuracyMeters", String(currentGeo.accuracyMeters));
      formData.append("deviceInfo", `KIOSK-${branchId} | ${navigator.userAgent.slice(0, 140)}`);
      formData.append("photo", capturedFile, capturedFile.name);

      const token = localStorage.getItem("token") || "";
      const response = await fetch(`${apiUrl}/api/v1/attendance/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "El código no es válido o no se ha podido registrar la asistencia.");
      }

      setStatusBanner({
        ok: true,
        text: `${data.employeeName ?? "Empleado"} · ${
          action === "check-in" ? "ENTRADA" : "SALIDA"
        } registrada a las ${data.serverTime ?? ""}`,
      });
      setPin("");
      setTimeout(() => {
        void camera.startCamera();
      }, 1500);
    } catch (err) {
      setStatusBanner({
        ok: false,
        text: err instanceof Error ? err.message : "No se ha podido registrar la asistencia.",
      });
      void camera.startCamera();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-3xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl grid grid-cols-1 md:grid-cols-2 gap-6">
      {/* Columna izquierda: Cámara en directo y centro de trabajo */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold">
              Terminal de fichaje
            </span>
            <h2 className="text-lg font-bold text-white">Terminal de fichaje</h2>
          </div>
          <select
            value={branchId}
            onChange={(e) => setBranchId(Number(e.target.value))}
            className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800">
          {camera.status === "captured" && camera.photoPreviewUrl ? (
            <img
              src={camera.photoPreviewUrl}
              alt="Fotografía capturada en la terminal"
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
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setAction("check-in")}
            className={`py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              action === "check-in"
                ? "bg-emerald-500 text-slate-950 border-emerald-400"
                : "bg-slate-950 text-slate-300 border-slate-800"
            }`}
          >
            Registrar entrada
          </button>
          <button
            type="button"
            onClick={() => setAction("check-out")}
            className={`py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              action === "check-out"
                ? "bg-amber-400 text-slate-950 border-amber-300"
                : "bg-slate-950 text-slate-300 border-slate-800"
            }`}
          >
            Registrar salida
          </button>
        </div>
      </div>

      {/* Código personal de cuatro cifras y teclado numérico */}
      <div className="flex flex-col justify-between space-y-4">
        <div className="text-center space-y-2">
          <p className="text-xs text-slate-400">Introduce tu código personal</p>
          <div className="flex justify-center gap-3">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="w-12 h-14 rounded-xl bg-slate-950 border border-slate-700 flex items-center justify-center text-2xl font-bold text-emerald-400"
              >
                {pin[idx] ? "•" : ""}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 max-w-xs w-full mx-auto">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => appendDigit(digit)}
              className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-bold text-white transition cursor-pointer"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin("")}
            className="h-14 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold border border-rose-500/30 cursor-pointer"
          >
            Limpiar
          </button>
          <button
            type="button"
            onClick={() => appendDigit("0")}
            className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-bold text-white transition cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((prev) => prev.slice(0, -1))}
            className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
          >
            Borrar
          </button>
        </div>

        <button
          type="button"
          disabled={submitting || pin.length !== 4}
          onClick={() => void handleKioskSubmit()}
          className="w-full py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm transition cursor-pointer"
        >
          {submitting
            ? "Registrando asistencia…"
            : `Confirmar ${action === "check-in" ? "Entrada" : "Salida"}`}
        </button>

        {statusBanner && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border text-center ${
              statusBanner.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/30 text-rose-300"
            }`}
          >
            {statusBanner.text}
          </div>
        )}
      </div>
    </section>
  );
}








