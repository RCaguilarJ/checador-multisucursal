import { useEffect, useMemo, useState } from "react";
import { apiEndpoint } from "../../config/api";

type Employee = {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  isActive: boolean;
};

type ConsultationRecord = {
  id: number;
  employeeId: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  checkInTime: string;
  checkOutTime: string | null;
  lateMinutes: number;
  gracePeriodMinutes: number | null;
  workMinutes: number | null;
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
  overtimeMinutes: number | null;
};

type ScheduledShift = {
  employeeId: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  status: "MISSING" | "PENDING" | "UPCOMING";
};

type ConsultationView = "weekly" | "in-progress";

function getCurrentMonday(): string {
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    dateParts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${getPart("year")}-${getPart("month")}-${getPart("day")}T00:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatDate(dateString: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${dateString}T00:00:00Z`));
}

function formatDuration(minutes: number | null): string {
  if (minutes === null) return "En curso";
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours} h ${String(remainingMinutes).padStart(2, "0")} min`;
}

function formatLateCalculation(record: ConsultationRecord): string {
  if (!record.scheduledStartTime) {
    return "Sin hora de inicio programada para reconstruir el cálculo.";
  }
  if (record.gracePeriodMinutes === null) {
    return `Retraso guardado al fichar: ${record.lateMinutes} min. La tolerancia no quedó guardada en este registro histórico.`;
  }

  const [startHour, startMinute] = record.scheduledStartTime.split(":").map(Number);
  const [checkInHour, checkInMinute, checkInSecond] = record.checkInTime.split(":").map(Number);
  const scheduledStartSeconds = startHour! * 3600 + startMinute! * 60;
  const checkInSeconds = checkInHour! * 3600 + checkInMinute! * 60 + (checkInSecond ?? 0);
  const elapsedMinutes = Math.floor((checkInSeconds - scheduledStartSeconds) / 60);
  const calculatedLateMinutes = Math.max(0, elapsedMinutes - record.gracePeriodMinutes);
  const comparison = calculatedLateMinutes === record.lateMinutes
    ? ""
    : ` Aviso: no coincide con los ${record.lateMinutes} min guardados.`;
  return `${Math.max(0, elapsedMinutes)} min desde inicio − ${record.gracePeriodMinutes} min de tolerancia = ${calculatedLateMinutes} min.${comparison}`;
}

function readToken(): string {
  return localStorage.getItem("token") || "";
}

export function AttendanceConsultations({ apiUrl }: { apiUrl: string }) {
  const [view, setView] = useState<ConsultationView>("weekly");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("all");
  const [weekStart, setWeekStart] = useState(getCurrentMonday);
  const [weeklyRecords, setWeeklyRecords] = useState<ConsultationRecord[]>([]);
  const [scheduledShifts, setScheduledShifts] = useState<ScheduledShift[]>([]);
  const [weeklyLoading, setWeeklyLoading] = useState(true);
  const [weeklyError, setWeeklyError] = useState("");
  const [historyRecords, setHistoryRecords] = useState<ConsultationRecord[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyOpenCount, setHistoryOpenCount] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [employeesError, setEmployeesError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const loadEmployees = async () => {
      setEmployeesLoading(true);
      setEmployeesError("");
      try {
        const response = await fetch(`${apiUrl}/api/v1/auth/users`, {
          headers: { Authorization: `Bearer ${readToken()}` },
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "No se pudieron cargar los empleados.");
        if (!Array.isArray(data.users)) throw new Error("La respuesta de empleados no es válida.");
        setEmployees(data.users.filter((user: Employee & { role?: string }) => user.role === "EMPLOYEE"));
      } catch (error) {
        if (!controller.signal.aborted) {
          setEmployeesError(error instanceof Error ? error.message : "No se pudieron cargar los empleados.");
        }
      } finally {
        if (!controller.signal.aborted) setEmployeesLoading(false);
      }
    };
    void loadEmployees();
    return () => controller.abort();
  }, [apiUrl]);

  useEffect(() => {
    if (view !== "weekly") return;
    const controller = new AbortController();
    const loadWeeklyRecords = async () => {
      setWeeklyLoading(true);
      setWeeklyError("");
      setWeeklyRecords([]);
      setScheduledShifts([]);
      try {
        const query = new URLSearchParams({ weekStart, employeeId: selectedEmployeeId });
        const response = await fetch(apiEndpoint(`/api/v1/attendance/consultations/weekly?${query}`), {
          headers: { Authorization: `Bearer ${readToken()}` },
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "No se pudo cargar la consulta semanal.");
        if (!Array.isArray(data.records) || !Array.isArray(data.scheduledShifts)) {
          throw new Error("La respuesta semanal no es válida.");
        }
        setWeeklyRecords(data.records);
        setScheduledShifts(data.scheduledShifts);
      } catch (error) {
        if (!controller.signal.aborted) {
          setWeeklyError(error instanceof Error ? error.message : "No se pudo cargar la consulta semanal.");
        }
      } finally {
        if (!controller.signal.aborted) setWeeklyLoading(false);
      }
    };
    void loadWeeklyRecords();
    return () => controller.abort();
  }, [view, weekStart, selectedEmployeeId]);

  useEffect(() => {
    if (view !== "in-progress" || selectedEmployeeId === "all") return;
    const controller = new AbortController();
    const loadHistory = async () => {
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const query = new URLSearchParams({
          employeeId: selectedEmployeeId,
          page: String(historyPage),
        });
        const response = await fetch(apiEndpoint(`/api/v1/attendance/consultations/history?${query}`), {
          headers: { Authorization: `Bearer ${readToken()}` },
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "No se pudo cargar el historial del empleado.");
        if (!Array.isArray(data.records) || !Number.isFinite(data.total) || !Number.isFinite(data.openCount)) {
          throw new Error("La respuesta del historial no es válida.");
        }
        setHistoryRecords(data.records);
        setHistoryTotal(data.total);
        setHistoryOpenCount(data.openCount);
      } catch (error) {
        if (!controller.signal.aborted) {
          setHistoryError(error instanceof Error ? error.message : "No se pudo cargar el historial del empleado.");
        }
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    };
    void loadHistory();
    return () => controller.abort();
  }, [view, selectedEmployeeId, historyPage]);

  const weeklyTotals = useMemo(() => {
    const workedMinutes = weeklyRecords.reduce((sum, record) => sum + (record.workMinutes ?? 0), 0);
    const lateMinutes = weeklyRecords.reduce((sum, record) => sum + record.lateMinutes, 0);
    const lateRecords = weeklyRecords.filter((record) => record.lateMinutes > 0).length;
    const overtimeMinutes = weeklyRecords.reduce((sum, record) => sum + (record.overtimeMinutes ?? 0), 0);
    const missingShifts = scheduledShifts.filter((shift) => shift.status === "MISSING").length;
    const employeesWithRecords = new Set(weeklyRecords.map((record) => record.employeeId)).size;
    return { workedMinutes, lateMinutes, lateRecords, overtimeMinutes, missingShifts, employeesWithRecords };
  }, [weeklyRecords, scheduledShifts]);

  const weekEnd = addDays(weekStart, 6);
  const historyPageCount = Math.max(1, Math.ceil(historyTotal / 100));

  async function exportCsv() {
    setExporting(true);
    setExportError("");
    try {
      const query = new URLSearchParams({
        view: view === "weekly" ? "weekly" : "history",
        ...(view === "weekly" ? { weekStart, employeeId: selectedEmployeeId } : { employeeId: selectedEmployeeId }),
      });
      const response = await fetch(apiEndpoint(`/api/v1/attendance/consultations/export?${query}`), {
        headers: { Authorization: `Bearer ${readToken()}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || "No se pudo exportar la consulta.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = view === "weekly" ? `asistencia-${weekStart}.csv` : `historial-empleado-${selectedEmployeeId}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "No se pudo exportar la consulta.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="attendance-consultations space-y-5">
      <header>
        <h2 className="text-xl font-bold text-white">Consultas de asistencia</h2>
        <p className="mt-1 text-sm text-slate-400">Revisa los días, horarios y duración de cada fichaje.</p>
        <div className="no-print mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={exporting || (view === "in-progress" && selectedEmployeeId === "all")} onClick={() => void exportCsv()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 disabled:opacity-40">
            {exporting ? "Preparando CSV…" : "Exportar CSV"}
          </button>
          <button type="button" onClick={() => window.print()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200">
            Imprimir / Guardar PDF
          </button>
        </div>
        {exportError && <p role="alert" className="no-print mt-2 text-sm text-rose-300">{exportError}</p>}
      </header>

      {employeesError && <p role="alert" className="no-print rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{employeesError}</p>}
      <div className="no-print flex flex-wrap gap-2" role="tablist" aria-label="Tipo de consulta">
        <button
          type="button"
          role="tab"
          aria-selected={view === "weekly"}
          onClick={() => setView("weekly")}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${view === "weekly" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}
        >
          Semanal
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "in-progress"}
          onClick={() => setView("in-progress")}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${view === "in-progress" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}
        >
          En curso e historial
        </button>
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="no-print flex flex-wrap items-end justify-between gap-3">
          <label className="flex min-w-56 flex-col gap-1 text-xs text-slate-400">
            Empleado
            <select
              value={selectedEmployeeId}
              onChange={(event) => {
                setSelectedEmployeeId(event.target.value);
                setHistoryPage(1);
              }}
              disabled={employeesLoading}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
            >
              <option value="all">Todos los empleados</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.fullName} · {employee.employeeCode}{employee.isActive ? "" : " (inactivo)"}
                </option>
              ))}
            </select>
          </label>

          {view === "weekly" && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWeekStart(addDays(weekStart, -7))}
                aria-label="Semana anterior"
                className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                ←
              </button>
              <p className="min-w-36 text-center text-sm text-slate-200">
                {formatDate(weekStart)} – {formatDate(weekEnd)}
              </p>
              <button
                type="button"
                onClick={() => setWeekStart(addDays(weekStart, 7))}
                aria-label="Semana siguiente"
                className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                →
              </button>
            </div>
          )}
        </div>

        {view === "weekly" ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <article className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs text-slate-400">Turnos sin ficha</p>
                <p className="mt-1 text-lg font-semibold text-rose-300">{weeklyLoading ? "…" : weeklyTotals.missingShifts}</p>
              </article>
              <article className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs text-slate-400">Fichajes</p>
                <p className="mt-1 text-lg font-semibold text-white">{weeklyLoading ? "…" : weeklyRecords.length}</p>
              </article>
              <article className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs text-slate-400">Horas registradas</p>
                <p className="mt-1 text-lg font-semibold text-emerald-400">{weeklyLoading ? "…" : formatDuration(weeklyTotals.workedMinutes)}</p>
              </article>
              <article className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs text-slate-400">Retrasos registrados</p>
                <p className="mt-1 text-lg font-semibold text-amber-300">
                  {weeklyLoading ? "…" : `${weeklyTotals.lateRecords} · ${formatDuration(weeklyTotals.lateMinutes)}`}
                </p>
              </article>
              <article className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs text-slate-400">Excedente sobre el turno</p>
                <p className="mt-1 text-lg font-semibold text-amber-300">{weeklyLoading ? "…" : formatDuration(weeklyTotals.overtimeMinutes)}</p>
              </article>
            </div>
            <p className="text-xs text-slate-400">
              {weeklyTotals.employeesWithRecords} empleados con fichajes esta semana. Las horas suman solo sesiones cerradas; los retrasos usan el cálculo guardado al fichar. El excedente mide minutos después de la salida programada y no descuenta descansos.
            </p>
            <details className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
              <summary className="cursor-pointer font-semibold text-slate-200">Cómo se calculan y verifican los minutos</summary>
              <div className="mt-2 space-y-1.5">
                <p><strong>Retraso:</strong> máximo entre 0 y los minutos completos entre la entrada registrada y el inicio programado, menos la tolerancia configurada. El backend guarda el resultado y, para fichajes nuevos, también guarda la tolerancia aplicada.</p>
                <p><strong>Excedente:</strong> máximo entre 0 y los minutos completos entre la salida registrada y el fin del turno guardado. Solo existe cuando el fichaje está cerrado.</p>
                <p>Los horarios se interpretan en la zona horaria de la sucursal. Cada fila muestra la fórmula aplicada. En fichajes antiguos sin tolerancia guardada se presenta el retraso histórico, pero no se puede reconstruir exactamente esa tolerancia.</p>
                <p>“Turnos programados sin ficha” se calcula con el horario vigente de la semana. Si no coincide con el horario guardado en un fichaje, verifica el historial de horarios antes de concluir que hubo retraso o falta.</p>
              </div>
            </details>
            <p className="text-xs text-slate-500">
              “Turno sin ficha” se basa en los días programados; valida permisos o descansos antes de considerarlo falta.
            </p>
            {weeklyError && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{weeklyError}</p>}
            <AttendanceTable
              records={weeklyRecords}
              loading={weeklyLoading}
              emptyMessage="No hay fichajes para esta semana."
              showEmployee
            />
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-white">Turnos programados sin ficha</h3>
              {scheduledShifts.length === 0 ? (
                <p className="text-xs text-slate-400">No hay turnos programados sin fichaje en esta semana.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead><tr className="border-b border-slate-800 text-slate-400"><th className="py-2 pr-4">Día</th><th className="py-2 pr-4">Empleado</th><th className="py-2 pr-4">Centro</th><th className="py-2 pr-4">Horario programado</th><th className="py-2">Estado</th></tr></thead>
                    <tbody className="divide-y divide-slate-800/70 text-slate-200">
                      {scheduledShifts.map((shift) => (
                        <tr key={`${shift.employeeId}-${shift.workDate}-${shift.scheduledStartTime}`}>
                          <td className="py-2.5 pr-4 whitespace-nowrap">{shift.workDate}</td>
                          <td className="py-2.5 pr-4">{shift.employeeName} · {shift.employeeCode}</td>
                          <td className="py-2.5 pr-4">{shift.branchName}</td>
                          <td className="py-2.5 pr-4 whitespace-nowrap">{shift.scheduledStartTime}–{shift.scheduledEndTime}</td>
                          <td className={`py-2.5 ${shift.status === "MISSING" ? "text-rose-300" : "text-amber-300"}`}>
                            {shift.status === "MISSING" ? "Turno finalizado sin ficha" : shift.status === "PENDING" ? "Pendiente" : "Próximo"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : selectedEmployeeId === "all" ? (
          <p className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm text-slate-300">
            Selecciona un empleado para consultar sus fichajes abiertos y su historial completo.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-4 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
              <p className="text-slate-300">Registros históricos: <strong className="text-white">{historyLoading ? "…" : historyTotal}</strong></p>
              <p className="text-slate-300">En curso: <strong className="text-amber-300">{historyLoading ? "…" : historyOpenCount}</strong></p>
            </div>
            <p className="text-xs text-slate-400">Se muestran las fichas desde la más reciente; usa la paginación para recorrer todo el historial.</p>
            {historyError && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{historyError}</p>}
            <AttendanceTable
              records={historyRecords}
              loading={historyLoading}
              emptyMessage="Este empleado todavía no tiene fichajes."
              showEmployee={false}
            />
            <div className="no-print flex items-center justify-between gap-3 text-sm text-slate-300">
              <button
                type="button"
                disabled={historyLoading || historyPage <= 1}
                onClick={() => setHistoryPage((page) => page - 1)}
                className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40"
              >
                Anterior
              </button>
              <span>Página {historyPage} de {historyPageCount}</span>
              <button
                type="button"
                disabled={historyLoading || historyPage >= historyPageCount}
                onClick={() => setHistoryPage((page) => page + 1)}
                className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40"
              >
                Siguiente
              </button>
            </div>
          </>
        )}
      </section>
    </section>
  );
}

function AttendanceTable({
  records,
  loading,
  emptyMessage,
  showEmployee,
}: {
  records: ConsultationRecord[];
  loading: boolean;
  emptyMessage: string;
  showEmployee: boolean;
}) {
  const columnCount = showEmployee ? 10 : 9;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-800 text-slate-400">
            <th className="py-2.5 pr-4">Día</th>
            {showEmployee && <th className="py-2.5 pr-4">Empleado</th>}
            <th className="py-2.5 pr-4">Correo</th>
            <th className="py-2.5 pr-4">Centro</th>
            <th className="py-2.5 pr-4">Entrada</th>
            <th className="py-2.5 pr-4">Salida</th>
            <th className="py-2.5 pr-4">Horario programado</th>
            <th className="py-2.5 pr-4">Tiempo registrado</th>
            <th className="py-2.5">Retraso</th>
            <th className="py-2.5">Excedente</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70 text-slate-200">
          {loading ? (
            <tr><td colSpan={columnCount} className="py-5 text-center text-slate-400">Cargando fichajes…</td></tr>
          ) : records.length === 0 ? (
            <tr><td colSpan={columnCount} className="py-5 text-center text-slate-400">{emptyMessage}</td></tr>
          ) : records.map((record) => (
            <tr key={record.id}>
              <td className="py-2.5 pr-4 whitespace-nowrap">{record.workDate}</td>
              {showEmployee && (
                <td className="py-2.5 pr-4">
                  <span className="block font-medium">{record.employeeName}</span>
                  <span className="text-slate-400">{record.employeeCode}</span>
                </td>
              )}
              <td className="py-2.5 pr-4">{record.email || "Sin correo"}</td>
              <td className="py-2.5 pr-4">{record.branchName}</td>
              <td className="py-2.5 pr-4 whitespace-nowrap">{record.checkInTime}</td>
              <td className={`py-2.5 pr-4 whitespace-nowrap ${record.checkOutTime ? "" : "text-amber-300"}`}>
                {record.checkOutTime ?? "En curso"}
              </td>
              <td className="py-2.5 pr-4 whitespace-nowrap">
                {record.scheduledStartTime && record.scheduledEndTime
                  ? `${record.scheduledStartTime}–${record.scheduledEndTime}`
                  : "Sin turno"}
              </td>
              <td className="py-2.5 pr-4 whitespace-nowrap">{formatDuration(record.workMinutes)}</td>
              <td className={`py-2.5 whitespace-nowrap ${record.lateMinutes > 0 ? "text-amber-300" : "text-slate-300"}`}>
                <span className="block">{record.lateMinutes > 0 ? `${record.lateMinutes} min` : "—"}</span>
                <span className="mt-1 block max-w-56 whitespace-normal text-[10px] leading-4 text-slate-500">
                  {formatLateCalculation(record)}
                </span>
              </td>
              <td className="py-2.5 whitespace-nowrap">
                {record.overtimeMinutes === null ? "—" : record.overtimeMinutes > 0 ? `${record.overtimeMinutes} min` : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
