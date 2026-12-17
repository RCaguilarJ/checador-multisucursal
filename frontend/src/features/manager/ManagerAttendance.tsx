import { useEffect, useState } from "react";
import { apiEndpoint } from "../../config/api";

type ManagerRecord = {
  id: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  checkInTime: string;
  checkOutTime: string | null;
  lateMinutes: number;
  workMinutes: number | null;
};

function todayInMexico(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function formatDuration(minutes: number | null): string {
  if (minutes === null) return "En curso";
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export function ManagerAttendance({ branchName }: { branchName: string }) {
  const [workDate, setWorkDate] = useState(todayInMexico);
  const [records, setRecords] = useState<ManagerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const loadRecords = async () => {
      setLoading(true);
      setError("");
      try {
        const token = localStorage.getItem("token") || "";
        const response = await fetch(apiEndpoint(`/api/v1/attendance/manager/records?date=${encodeURIComponent(workDate)}`), {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "No se pudieron cargar las asistencias.");
        if (!Array.isArray(data.records)) throw new Error("La respuesta de asistencias no es válida.");
        setRecords(data.records);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "No se pudieron cargar las asistencias.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void loadRecords();
    return () => controller.abort();
  }, [workDate]);

  return (
    <section className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Asistencia de sucursal</h2>
          <p className="mt-1 text-sm text-slate-400">{branchName} · consulta de solo lectura</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          Fecha
          <input type="date" value={workDate} onChange={(event) => setWorkDate(event.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white" />
        </label>
      </header>
      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
      <p className="text-xs text-slate-400">{loading ? "Cargando…" : `${records.length} fichajes · ${records.filter((record) => record.checkOutTime === null).length} salidas pendientes`}</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead><tr className="border-b border-slate-800 text-slate-400"><th className="py-2.5 pr-4">Empleado</th><th className="py-2.5 pr-4">Correo</th><th className="py-2.5 pr-4">Entrada</th><th className="py-2.5 pr-4">Salida</th><th className="py-2.5 pr-4">Tiempo</th><th className="py-2.5">Retraso</th></tr></thead>
          <tbody className="divide-y divide-slate-800 text-slate-200">
            {loading ? <tr><td colSpan={6} className="py-5 text-center text-slate-400">Cargando fichajes…</td></tr>
              : records.length === 0 ? <tr><td colSpan={6} className="py-5 text-center text-slate-400">No hay fichajes para esta fecha.</td></tr>
                : records.map((record) => <tr key={record.id}>
                  <td className="py-2.5 pr-4"><span className="block font-medium">{record.employeeName}</span><span className="text-slate-400">{record.employeeCode}</span></td>
                  <td className="py-2.5 pr-4">{record.email || "Sin correo"}</td>
                  <td className="py-2.5 pr-4">{record.checkInTime}</td>
                  <td className={`py-2.5 pr-4 ${record.checkOutTime ? "" : "text-amber-300"}`}>{record.checkOutTime ?? "En curso"}</td>
                  <td className="py-2.5 pr-4">{formatDuration(record.workMinutes)}</td>
                  <td className={record.lateMinutes > 0 ? "py-2.5 text-amber-300" : "py-2.5"}>{record.lateMinutes > 0 ? `${record.lateMinutes} min` : "—"}</td>
                </tr>)}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">Las correcciones y la descarga de reportes están reservadas a Administración.</p>
    </section>
  );
}
