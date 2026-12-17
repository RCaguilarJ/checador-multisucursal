import { useEffect, useState, type FormEvent } from "react";
import { EmployeeCheckView } from "./features/employee/EmployeeCheckView";
import { LoginView } from "./features/auth/LoginView";
import { AttendanceConsultations } from "./features/admin/AttendanceConsultations";
import { UserManagement } from "./features/admin/UserManagement";
import { BranchManagement } from "./features/admin/BranchManagement";
import { KioskCheckView } from "./features/kiosk/KioskCheckView";
import { ManagerAttendance } from "./features/manager/ManagerAttendance";
import { API_CONFIGURATION_ERROR, API_URL, apiEndpoint } from "./config/api";

type User = {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE" | "KIOSK";
  branchId: number | null;
  branchName: string | null;
  privacyNoticeAccepted: boolean;
};

type AttendanceRecord = {
  id: number;
  workDate: string;
  employeeName: string;
  employeeCode: string;
  email: string;
  branchName: string;
  checkInTime: string;
  checkOutTime: string | null;
  distanceMeters: number;
  withinGeofence: boolean;
  lateMinutes: number;
  integrityHash: string;
  hasCheckInPhoto: boolean;
  hasCheckOutPhoto: boolean;
};

function currentMexicoDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function dateTimeInput(workDate: string, time: string, isCheckout: boolean, checkInTime = ""): string {
  const date = new Date(`${workDate}T00:00:00Z`);
  if (isCheckout && checkInTime && time.slice(0, 5) <= checkInTime.slice(0, 5)) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  const datePart = date.toISOString().slice(0, 10);
  return `${datePart}T${time.slice(0, 5)}`;
}

async function readResponse(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || "No se ha podido completar la operación.");
  }
  return data;
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(apiEndpoint(path), init);
  } catch {
    throw new Error(
      "No se puede conectar con el servidor. Comprueba que el backend está iniciado con «npm run dev:backend»."
    );
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const isKioskMode = new URLSearchParams(window.location.search).get("terminal") === "1";

  useEffect(() => {
    if (isKioskMode) return;
    if (API_CONFIGURATION_ERROR) {
      setLoading(false);
      return;
    }
    const token = localStorage.getItem("token");
    if (!token) {
      setLoading(false);
      return;
    }

    fetchApi("/api/v1/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(readResponse)
      .then(({ user: currentUser }: { user: User }) => setUser(currentUser))
      .catch(() => localStorage.removeItem("token"))
      .finally(() => setLoading(false));
  }, [isKioskMode]);

  if (API_CONFIGURATION_ERROR) {
    return <main className="min-h-screen bg-black p-6 text-slate-100"><section className="mx-auto mt-16 max-w-xl rounded-2xl border border-amber-700 bg-neutral-950 p-6"><h1 className="text-lg font-bold">Falta configurar el servidor</h1><p className="mt-2 text-sm text-slate-300">{API_CONFIGURATION_ERROR}</p></section></main>;
  }

  if (isKioskMode) {
    return <main className="min-h-screen bg-black p-4 text-slate-100"><KioskCheckView /></main>;
  }

  async function handleLogin(email: string, password: string) {
    const result = await readResponse(
      await fetchApi("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      })
    );
    localStorage.setItem("token", result.token);
    setUser(result.user as User);
  }

  function handleLogout() {
    localStorage.removeItem("token");
    setUser(null);
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-black text-slate-300 flex items-center justify-center">
        Comprobando la sesión…
      </main>
    );
  }

  if (!user) {
    return (
      <LoginView
        onLogin={handleLogin}
      />
    );
  }

  const isAdmin = user.role === "ADMIN";
  const isEmployee = user.role === "EMPLOYEE";
  const isKiosk = user.role === "KIOSK";
  const isManager = user.role === "MANAGER";

  return (
    <div className="min-h-screen bg-black text-slate-100 flex flex-col">
      <header className="border-b border-neutral-800 bg-neutral-950 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">
            Control de asistencia
          </span>
          <h1 className="text-base font-bold text-white">Control de asistencia multisucursal</h1>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-sm font-semibold text-white">{user.fullName}</p>
            <p className="text-xs text-slate-400">
              {isAdmin ? "Administración" : user.branchName ?? "Empleado"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            Cerrar sesión
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 md:p-6 max-w-6xl w-full mx-auto">
        {isEmployee && (
          <EmployeeCheckView
            user={{ id: user.id, fullName: user.fullName, employeeCode: user.employeeCode, branchId: user.branchId, privacyNoticeAccepted: user.privacyNoticeAccepted }}
            onLogout={handleLogout}
          />
        )}
        {isAdmin && <AdminPanel />}
        {isManager && <ManagerAttendance branchName={user.branchName ?? "Sucursal"} />}
        {isKiosk && <KioskCheckView />}
        {!isAdmin && !isEmployee && !isKiosk && !isManager && (
          <section className="mx-auto max-w-lg rounded-xl border border-slate-800 bg-slate-900 p-6 text-center">
            <h2 className="text-lg font-bold">Acceso de terminal</h2>
            <p className="mt-2 text-sm text-slate-400">Esta cuenta está reservada para el terminal de fichaje.</p>
          </section>
        )}
      </main>
    </div>
  );
}

function AdminPanel() {
  const [section, setSection] = useState<"overview" | "accounts" | "branches" | "consultations">("overview");
  const [workDate, setWorkDate] = useState(currentMexicoDate);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [recordsError, setRecordsError] = useState("");
  const [selectedPhoto, setSelectedPhoto] = useState<{ id: number; type: "check-in" | "check-out"; url: string } | null>(null);
  const [photoLoadingId, setPhotoLoadingId] = useState<number | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [recordsRefresh, setRecordsRefresh] = useState(0);
  const [correctionRecord, setCorrectionRecord] = useState<AttendanceRecord | null>(null);
  const [correctionCheckIn, setCorrectionCheckIn] = useState("");
  const [correctionCheckOut, setCorrectionCheckOut] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionError, setCorrectionError] = useState("");
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [auditRecordId, setAuditRecordId] = useState<number | null>(null);
  const [auditHistory, setAuditHistory] = useState<Array<{
    actorName: string;
    reason: string;
    before: unknown;
    after: unknown;
    previousHash: string;
    auditHash: string;
    createdAt: string;
  }>>([]);
  const [auditError, setAuditError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const loadRecords = async () => {
      setRecordsLoading(true);
      setRecordsError("");
      setRecords([]);
      try {
        const token = localStorage.getItem("token") || "";
        const response = await fetch(
          apiEndpoint(`/api/v1/attendance/records?date=${encodeURIComponent(workDate)}`),
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.message || "No se pudieron cargar los registros de asistencia.");
        }
        if (!Array.isArray(data.records)) {
          throw new Error("El servidor devolvió una respuesta de asistencia no válida.");
        }
        setRecords(data.records);
      } catch (error) {
        if (!controller.signal.aborted) {
          setRecordsError(error instanceof Error ? error.message : "No se pudieron cargar los registros de asistencia.");
        }
      } finally {
        if (!controller.signal.aborted) setRecordsLoading(false);
      }
    };
    void loadRecords();
    return () => controller.abort();
  }, [workDate, recordsRefresh]);

  useEffect(() => () => {
    if (selectedPhoto) URL.revokeObjectURL(selectedPhoto.url);
  }, [selectedPhoto]);

  async function showEvidence(record: AttendanceRecord, type: "check-in" | "check-out") {
    setPhotoLoadingId(record.id);
    setPhotoError("");
    try {
      const token = localStorage.getItem("token") || "";
      const response = await fetch(
        apiEndpoint(`/api/v1/attendance/records/${record.id}/photo?type=${type}`),
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || "No se pudo cargar la fotografía.");
      }
      const url = URL.createObjectURL(await response.blob());
      setSelectedPhoto({ id: record.id, type, url });
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "No se pudo cargar la fotografía.");
    } finally {
      setPhotoLoadingId(null);
    }
  }

  function openCorrection(record: AttendanceRecord) {
    setCorrectionRecord(record);
    setCorrectionCheckIn(dateTimeInput(record.workDate, record.checkInTime, false));
    setCorrectionCheckOut(record.checkOutTime
      ? dateTimeInput(record.workDate, record.checkOutTime, true, record.checkInTime)
      : "");
    setCorrectionReason("");
    setCorrectionError("");
  }

  async function saveCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!correctionRecord) return;
    setCorrectionSaving(true);
    setCorrectionError("");
    try {
      const token = localStorage.getItem("token") || "";
      const response = await fetch(apiEndpoint(`/api/v1/attendance/records/${correctionRecord.id}/correction`), {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          checkInAt: correctionCheckIn,
          checkOutAt: correctionCheckOut || null,
          reason: correctionReason,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "No se pudo guardar la corrección.");
      setCorrectionRecord(null);
      setRecordsRefresh((value) => value + 1);
    } catch (error) {
      setCorrectionError(error instanceof Error ? error.message : "No se pudo guardar la corrección.");
    } finally {
      setCorrectionSaving(false);
    }
  }

  async function showAuditHistory(recordId: number) {
    setAuditRecordId(recordId);
    setAuditHistory([]);
    setAuditError("");
    try {
      const token = localStorage.getItem("token") || "";
      const response = await fetch(apiEndpoint(`/api/v1/attendance/records/${recordId}/audit`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "No se pudo cargar el historial.");
      if (!Array.isArray(data.history)) throw new Error("La respuesta del historial no es válida.");
      setAuditHistory(data.history);
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : "No se pudo cargar el historial.");
    }
  }

  const pendingCheckOuts = records.filter((record) => record.checkOutTime === null).length;

  return (
    <section className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label="Secciones de administración">
        <button type="button" onClick={() => setSection("overview")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "overview" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Resumen</button>
        <button type="button" onClick={() => setSection("consultations")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "consultations" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Consultas</button>
        <button type="button" onClick={() => setSection("accounts")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "accounts" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Cuentas de acceso</button>
        <button type="button" onClick={() => setSection("branches")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "branches" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Sucursales</button>
      </nav>
      {section === "accounts" ? <UserManagement apiUrl={API_URL} /> : section === "branches" ? <BranchManagement apiUrl={API_URL} /> : section === "consultations" ? <AttendanceConsultations apiUrl={API_URL} /> : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <p className="text-xs text-slate-400">Registros del día</p>
              <p className="mt-1 text-xl font-semibold text-emerald-400">{recordsLoading ? "…" : records.length}</p>
            </article>
            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
              <p className="text-xs text-slate-400">Salidas pendientes</p>
              <p className="mt-1 text-xl font-semibold text-amber-300">{recordsLoading ? "…" : pendingCheckOuts}</p>
            </article>
          </div>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">Registro de asistencia y evidencias</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Consulta los horarios, correos y evidencia registrada para cada empleado.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-300">
                Fecha
                <input
                  type="date"
                  value={workDate}
                  onChange={(event) => setWorkDate(event.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            {recordsError && <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{recordsError}</p>}
            {photoError && <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{photoError}</p>}
            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2.5 pr-4">Empleado</th>
                    <th className="py-2.5 pr-4">Correo</th>
                    <th className="py-2.5 pr-4">Centro</th>
                    <th className="py-2.5 pr-4">Entrada</th>
                    <th className="py-2.5 pr-4">Salida</th>
                    <th className="py-2.5 pr-4">Zona de fichaje</th>
                    <th className="py-2.5 pr-4">Evidencia</th>
                    <th className="py-2.5">Código SHA-256</th>
                    <th className="py-2.5">Administración</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {recordsLoading ? (
                    <tr><td colSpan={9} className="py-5 text-center text-slate-400">Cargando registros…</td></tr>
                  ) : records.length === 0 ? (
                    <tr><td colSpan={9} className="py-5 text-center text-slate-400">No hay registros para esta fecha.</td></tr>
                  ) : records.map((record) => (
                    <tr key={record.id}>
                      <td className="py-2.5 pr-4">
                        <span className="block font-medium">{record.employeeName}</span>
                        <span className="text-slate-400">{record.employeeCode}</span>
                      </td>
                      <td className="py-2.5 pr-4">{record.email || "Sin correo"}</td>
                      <td className="py-2.5 pr-4">{record.branchName}</td>
                      <td className="py-2.5 pr-4">{record.checkInTime}</td>
                      <td className={`py-2.5 pr-4 ${record.checkOutTime ? "" : "text-amber-300"}`}>
                        {record.checkOutTime ?? "Pendiente"}
                      </td>
                      <td className={`py-2.5 pr-4 ${record.withinGeofence ? "text-emerald-400" : "text-rose-400"}`}>
                        {record.withinGeofence ? "Dentro" : "Fuera"} ({record.distanceMeters.toLocaleString("es-MX", { maximumFractionDigits: 1 })} m)
                      </td>
                      <td className="py-2.5 pr-4">
                        {record.hasCheckInPhoto ? (
                          <button
                            type="button"
                            onClick={() => void showEvidence(record, "check-in")}
                            disabled={photoLoadingId === record.id}
                            className="text-emerald-300 underline hover:text-emerald-200 disabled:opacity-50"
                          >
                            {photoLoadingId === record.id ? "Cargando…" : "Entrada"}
                          </button>
                        ) : <span className="text-slate-500">Entrada: no disponible</span>}
                        {record.checkOutTime && <button
                          type="button"
                          onClick={() => void showEvidence(record, "check-out")}
                          disabled={photoLoadingId === record.id || !record.hasCheckOutPhoto}
                          className="ml-2 text-emerald-300 underline hover:text-emerald-200 disabled:text-slate-500 disabled:no-underline"
                        >
                          {record.hasCheckOutPhoto ? "Salida" : "Salida: no disponible"}
                        </button>}
                      </td>
                      <td className="py-2.5 font-mono text-slate-400" title={record.integrityHash}>
                        {record.integrityHash ? `${record.integrityHash.slice(0, 12)}…${record.integrityHash.slice(-8)}` : "—"}
                      </td>
                      <td className="py-2.5 whitespace-nowrap">
                        <button type="button" onClick={() => openCorrection(record)} className="mr-2 text-amber-300 underline">Corregir</button>
                        <button type="button" onClick={() => void showAuditHistory(record.id)} className="text-emerald-300 underline">Historial</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {selectedPhoto && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="presentation" onClick={() => setSelectedPhoto(null)}>
              <section
                role="dialog"
                aria-modal="true"
                aria-label={`Evidencia fotográfica de ${selectedPhoto.type === "check-in" ? "entrada" : "salida"}`}
                className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-950 p-4 shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="font-semibold text-white">Evidencia de {selectedPhoto.type === "check-in" ? "entrada" : "salida"}</h2>
                  <button type="button" onClick={() => setSelectedPhoto(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800">Cerrar</button>
                </div>
                <img src={selectedPhoto.url} alt={`Fotografía de evidencia de ${selectedPhoto.type === "check-in" ? "entrada" : "salida"} del registro ${selectedPhoto.id}`} className="max-h-[75vh] w-full rounded-lg object-contain" />
              </section>
            </div>
          )}
        </>
      )}
      {correctionRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <form onSubmit={saveCorrection} className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-700 bg-slate-950 p-5">
            <h2 className="text-lg font-bold text-white">Corregir ficha · {correctionRecord.employeeName}</h2>
            <p className="text-xs text-slate-400">La corrección conserva los valores anteriores, el motivo, la cuenta administradora y una huella encadenada.</p>
            <label className="block space-y-1 text-sm text-slate-300">Entrada<input required type="datetime-local" value={correctionCheckIn} onChange={(event) => setCorrectionCheckIn(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" /></label>
            <label className="block space-y-1 text-sm text-slate-300">Salida (vacía si sigue abierta)<input type="datetime-local" value={correctionCheckOut} onChange={(event) => setCorrectionCheckOut(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" /></label>
            <label className="block space-y-1 text-sm text-slate-300">Motivo obligatorio<textarea required minLength={8} maxLength={1000} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" /></label>
            {correctionError && <p role="alert" className="text-sm text-rose-300">{correctionError}</p>}
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setCorrectionRecord(null)} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200">Cancelar</button><button disabled={correctionSaving} className="rounded-lg bg-emerald-500 px-3 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{correctionSaving ? "Guardando…" : "Guardar corrección"}</button></div>
          </form>
        </div>
      )}
      {auditRecordId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setAuditRecordId(null)}>
          <section role="dialog" aria-modal="true" aria-label="Historial de correcciones" className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-5" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between"><h2 className="text-lg font-bold text-white">Historial de correcciones · ficha #{auditRecordId}</h2><button type="button" onClick={() => setAuditRecordId(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-200">Cerrar</button></div>
            {auditError && <p role="alert" className="text-sm text-rose-300">{auditError}</p>}
            {auditHistory.length === 0 && !auditError ? <p className="text-sm text-slate-400">No hay correcciones registradas.</p> : auditHistory.map((entry, index) => <article key={entry.auditHash} className="space-y-2 rounded-xl border border-slate-800 p-3 text-xs text-slate-300"><p><strong>{entry.actorName}</strong> · {entry.createdAt}</p><p>Motivo: {entry.reason}</p><p>Antes: <code>{JSON.stringify(entry.before)}</code></p><p>Después: <code>{JSON.stringify(entry.after)}</code></p><p className="break-all font-mono text-slate-500">Huella #{index + 1}: {entry.auditHash}</p></article>)}
          </section>
        </div>
      )}
    </section>
  );
}


