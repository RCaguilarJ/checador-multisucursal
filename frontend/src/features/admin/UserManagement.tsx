import { useCallback, useEffect, useState, type FormEvent } from "react";

type ManagedUser = {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE";
  branchId: number | null;
  branchName: string | null;
  isActive: boolean;
  schedules: EmployeeShift[];
  dateSchedules: EmployeeDateShift[];
};

type Branch = { id: number; name: string };
type EmployeeDateShift = {
  id: number;
  branchId: number;
  branchName: string;
  workDate: string;
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  gracePeriodMinutes: number;
};
type EmployeeShift = {
  branchId: number;
  branchName: string;
  dayOfWeek: number;
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  gracePeriodMinutes: number;
};
type ShiftForm = Omit<EmployeeShift, "branchName" | "branchId" | "gracePeriodMinutes"> & {
  branchId: string;
  gracePeriodMinutes: string;
};
type DateShiftForm = Omit<EmployeeDateShift, "id" | "branchName" | "branchId" | "gracePeriodMinutes"> & {
  branchId: string;
  gracePeriodMinutes: string;
};
type FormValues = {
  employeeCode: string;
  fullName: string;
  email: string;
  password: string;
  pin: string;
  role: ManagedUser["role"];
  branchId: string;
  schedules: ShiftForm[];
  dateSchedules: DateShiftForm[];
};

const WEEK_DAYS = [
  { value: 1, label: "Lun" },
  { value: 2, label: "Mar" },
  { value: 3, label: "Mié" },
  { value: 4, label: "Jue" },
  { value: 5, label: "Vie" },
  { value: 6, label: "Sáb" },
  { value: 7, label: "Dom" },
];

const emptyForm: FormValues = {
  employeeCode: "",
  fullName: "",
  email: "",
  password: "",
  pin: "",
  role: "EMPLOYEE",
  branchId: "",
  schedules: [],
  dateSchedules: [],
};

function getLocalDateInputValue(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function readToken() {
  return localStorage.getItem("token") || "";
}

export function UserManagement({ apiUrl }: { apiUrl: string }) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [existingDateSchedules, setExistingDateSchedules] = useState<EmployeeDateShift[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/users`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "No se han podido cargar las cuentas.");
      setUsers(data.users);
      setBranches(data.branches);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se han podido cargar las cuentas.");
    } finally {
      setLoading(false);
    }
  }, [apiUrl]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  function startEdit(user: ManagedUser) {
    setEditingId(user.id);
    setNotice(null);
    setError(null);
    setExistingDateSchedules(user.dateSchedules);
    setForm({
      employeeCode: user.employeeCode,
      fullName: user.fullName,
      email: user.email,
      password: "",
      pin: "",
      role: user.role,
      branchId: user.branchId === null ? "" : String(user.branchId),
      schedules: user.schedules.map((schedule) => ({
        branchId: String(schedule.branchId),
        dayOfWeek: schedule.dayOfWeek,
        shiftName: schedule.shiftName,
        scheduledStartTime: schedule.scheduledStartTime,
        scheduledEndTime: schedule.scheduledEndTime,
        gracePeriodMinutes: String(schedule.gracePeriodMinutes),
      })),
      dateSchedules: [],
    });
    document.getElementById("account-form")?.scrollIntoView({ behavior: "smooth" });
  }

  function resetForm() {
    setEditingId(null);
    setExistingDateSchedules([]);
    setForm(emptyForm);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.role === "EMPLOYEE" && form.schedules.length === 0) {
      setError("Agrega al menos un turno para el empleado.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `${apiUrl}/api/v1/auth/users${editingId === null ? "" : `/${editingId}`}`,
        {
          method: editingId === null ? "POST" : "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${readToken()}`,
          },
          body: JSON.stringify({
            ...form,
            branchId: form.branchId ? Number(form.branchId) : null,
            schedules: form.role === "EMPLOYEE"
              ? form.schedules.map((schedule) => ({
                  ...schedule,
                  branchId: Number(schedule.branchId),
                  gracePeriodMinutes: Number(schedule.gracePeriodMinutes),
                }))
              : [],
            dateSchedules: form.role === "EMPLOYEE"
              ? form.dateSchedules.map((schedule) => ({
                  ...schedule,
                  branchId: Number(schedule.branchId),
                  gracePeriodMinutes: Number(schedule.gracePeriodMinutes),
                }))
              : [],
            ...(form.password ? {} : { password: undefined }),
          }),
        }
      );
      const data = response.status === 204 ? null : await response.json();
      if (!response.ok) throw new Error(data?.message || "No se ha podido guardar la cuenta.");
      resetForm();
      setNotice(editingId === null ? "Cuenta creada correctamente." : "Cuenta actualizada correctamente.");
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se ha podido guardar la cuenta.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteUser(user: ManagedUser) {
    if (!window.confirm(`¿Quieres eliminar el acceso de ${user.fullName}? Si tiene registros asociados, se desactivará.`)) return;
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/users/${user.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${readToken()}` },
      });
      const data = response.status === 204 ? null : await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || "No se ha podido eliminar la cuenta.");
      setNotice("Se ha eliminado o desactivado el acceso.");
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se ha podido eliminar la cuenta.");
    }
  }

  return (
    <section className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <div>
        <h2 className="text-lg font-bold text-white">Cuentas de acceso</h2>
        <p className="mt-1 text-sm text-slate-400">Crea y administra las cuentas de administración y del personal.</p>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

      <form id="account-form" onSubmit={submitForm} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 md:grid-cols-2">
        <h3 className="md:col-span-2 text-sm font-semibold text-white">{editingId === null ? "Crear una cuenta" : "Editar cuenta"}</h3>
        <label className="space-y-1 text-xs text-slate-300">Código de empleado
          <input required autoComplete="off" value={form.employeeCode} onChange={(event) => setForm({ ...form, employeeCode: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="space-y-1 text-xs text-slate-300">Nombre completo
          <input required autoComplete="name" value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="space-y-1 text-xs text-slate-300">Correo electrónico
          <input required type="email" autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="space-y-1 text-xs text-slate-300">{editingId === null ? "Contraseña inicial" : "Nueva contraseña (opcional)"}
          <input required={editingId === null} minLength={8} type="password" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        {form.role === "EMPLOYEE" && <label className="space-y-1 text-xs text-slate-300">PIN para terminal (4 cifras, opcional)
          <input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" value={form.pin} onChange={(event) => setForm({ ...form, pin: event.target.value.replace(/\D/g, "").slice(0, 4) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <span className="block text-slate-500">Al editar, déjalo vacío para conservar el PIN actual.</span>
        </label>}
        <label className="space-y-1 text-xs text-slate-300">Rol
          <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as FormValues["role"] })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white">
            <option value="EMPLOYEE">Empleado</option><option value="MANAGER">Encargado</option><option value="ADMIN">Administrador</option>
          </select>
        </label>
        {form.role !== "ADMIN" && <label className="space-y-1 text-xs text-slate-300">Centro de trabajo
          <select required value={form.branchId} onChange={(event) => setForm({ ...form, branchId: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white">
            <option value="">Selecciona un centro</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>}
        {form.role === "EMPLOYEE" && (
          <>
            <div className="space-y-3 md:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-xs font-semibold text-slate-300">Turnos semanales</h4>
                <button
                  type="button"
                  onClick={() => setForm((current) => ({
                    ...current,
                    schedules: [...current.schedules, {
                      branchId: current.branchId,
                      dayOfWeek: 1,
                      shiftName: "Turno",
                      scheduledStartTime: "08:00",
                      scheduledEndTime: "16:00",
                      gracePeriodMinutes: "10",
                    }],
                  }))}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-emerald-300"
                >
                  Añadir turno
                </button>
              </div>
              {form.schedules.length === 0 && <p className="text-xs text-slate-500">Aún no hay turnos. Añade uno por cada día, horario y sucursal que corresponda.</p>}
              {form.schedules.map((schedule, index) => (
                <div key={index} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-800 bg-slate-900 p-3 sm:grid-cols-2 lg:grid-cols-6">
                  <label className="space-y-1 text-xs text-slate-400">Sucursal
                    <select required value={schedule.branchId} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, branchId: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white">
                      <option value="">Selecciona</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Día
                    <select value={schedule.dayOfWeek} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, dayOfWeek: Number(event.target.value) } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white">
                      {WEEK_DAYS.map((day) => <option key={day.value} value={day.value}>{day.label}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Nombre<input required value={schedule.shiftName} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, shiftName: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" /></label>
                  <label className="space-y-1 text-xs text-slate-400">Entrada<input required type="time" value={schedule.scheduledStartTime} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, scheduledStartTime: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" /></label>
                  <label className="space-y-1 text-xs text-slate-400">Salida<input required type="time" value={schedule.scheduledEndTime} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, scheduledEndTime: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" /></label>
                  <div className="flex items-end gap-2">
                    <label className="flex-1 space-y-1 text-xs text-slate-400">Tolerancia (min)<input required type="number" min="0" max="120" value={schedule.gracePeriodMinutes} onChange={(event) => setForm((current) => ({ ...current, schedules: current.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, gracePeriodMinutes: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" /></label>
                    <button type="button" aria-label="Quitar turno" onClick={() => setForm((current) => ({ ...current, schedules: current.schedules.filter((_, itemIndex) => itemIndex !== index) }))} className="rounded border border-rose-900 px-2 py-2 text-xs text-rose-300">Quitar</button>
                  </div>
                </div>
              ))}
              <p className="text-xs text-slate-500">Puedes asignar varios turnos y sucursales por semana. Los cambios entran en vigor al día siguiente; la salida puede ser al día siguiente si la hora es menor que la entrada.</p>
            </div>
            <div className="space-y-3 md:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-xs font-semibold text-slate-300">Turnos extraordinarios por fecha</h4>
                <button
                  type="button"
                  onClick={() => setForm((current) => ({
                    ...current,
                    dateSchedules: [...current.dateSchedules, {
                      branchId: current.branchId,
                      workDate: getLocalDateInputValue(),
                      shiftName: "Turno de emergencia",
                      scheduledStartTime: "22:00",
                      scheduledEndTime: "23:00",
                      gracePeriodMinutes: "10",
                    }],
                  }))}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-amber-300"
                >
                  Añadir turno por fecha
                </button>
              </div>
              {existingDateSchedules.length > 0 && (
                <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <p className="text-xs font-semibold text-slate-400">Turnos por fecha ya guardados</p>
                  {existingDateSchedules.map((schedule) => (
                    <p key={schedule.id} className="text-xs text-slate-300">
                      {schedule.workDate} · {schedule.shiftName} · {schedule.scheduledStartTime}–{schedule.scheduledEndTime} · {schedule.branchName}
                    </p>
                  ))}
                </div>
              )}
              {form.dateSchedules.map((schedule, index) => (
                <div key={index} className="grid grid-cols-1 gap-2 rounded-lg border border-amber-900/50 bg-slate-900 p-3 sm:grid-cols-2 lg:grid-cols-7">
                  <label className="space-y-1 text-xs text-slate-400">Sucursal
                    <select required value={schedule.branchId} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, branchId: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white">
                      <option value="">Selecciona</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Fecha
                    <input required type="date" min={getLocalDateInputValue()} value={schedule.workDate} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, workDate: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Nombre
                    <input required maxLength={100} value={schedule.shiftName} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, shiftName: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Entrada
                    <input required type="time" value={schedule.scheduledStartTime} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, scheduledStartTime: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Salida
                    <input required type="time" value={schedule.scheduledEndTime} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, scheduledEndTime: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">Tolerancia (min)
                    <input required type="number" min="0" max="120" value={schedule.gracePeriodMinutes} onChange={(event) => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.map((item, itemIndex) => itemIndex === index ? { ...item, gracePeriodMinutes: event.target.value } : item) }))} className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white" />
                  </label>
                  <button type="button" onClick={() => setForm((current) => ({ ...current, dateSchedules: current.dateSchedules.filter((_, itemIndex) => itemIndex !== index) }))} className="self-end rounded border border-rose-900 px-2 py-2 text-xs text-rose-300">Quitar</button>
                </div>
              ))}
              <p className="text-xs text-slate-500">El turno se aplicará solo en la fecha indicada y no modificará los turnos semanales. No se pueden agregar fechas pasadas.</p>
            </div>
          </>
        )}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button disabled={saving} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Guardando…" : editingId === null ? "Crear cuenta" : "Guardar cambios"}</button>
          {editingId !== null && <button type="button" onClick={resetForm} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200">Cancelar</button>}
        </div>
      </form>

      <div className="overflow-x-auto">
        {loading ? <p className="py-4 text-sm text-slate-400">Cargando cuentas…</p> : users.length === 0 ? <p className="py-4 text-sm text-slate-400">No hay cuentas creadas todavía. Crea la primera cuenta desde el formulario.</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-slate-800 text-xs text-slate-400"><th className="py-2 pr-3">Código</th><th className="py-2 pr-3">Nombre</th><th className="py-2 pr-3">Correo</th><th className="py-2 pr-3">Rol</th><th className="py-2 pr-3">Centro</th><th className="py-2 pr-3">Horario</th><th className="py-2 pr-3">Estado</th><th className="py-2">Acciones</th></tr></thead>
            <tbody className="divide-y divide-slate-800 text-slate-200">{users.map((user) => <tr key={user.id} className={!user.isActive ? "opacity-50" : ""}>
              <td className="py-3 pr-3">{user.employeeCode}</td><td className="py-3 pr-3">{user.fullName}</td><td className="py-3 pr-3">{user.email}</td><td className="py-3 pr-3">{{ ADMIN: "Administrador", MANAGER: "Encargado", EMPLOYEE: "Empleado" }[user.role]}</td><td className="py-3 pr-3">{user.branchName ?? "Todos los centros"}</td><td className="py-3 pr-3">{user.schedules.map((shift, index) => <span key={`weekly-${index}`} className="block whitespace-nowrap text-xs">{WEEK_DAYS.find((day) => day.value === shift.dayOfWeek)?.label} · {shift.shiftName} · {shift.scheduledStartTime}–{shift.scheduledEndTime} · {shift.branchName}</span>)}{user.dateSchedules.map((shift) => <span key={`date-${shift.id}`} className="block whitespace-nowrap text-xs text-amber-300">{shift.workDate} · {shift.shiftName} · {shift.scheduledStartTime}–{shift.scheduledEndTime} · {shift.branchName}</span>)}{!user.schedules.length && !user.dateSchedules.length && "—"}</td><td className="py-3 pr-3">{user.isActive ? "Activa" : "Desactivada"}</td>
              <td className="py-3"><div className="flex gap-2"><button type="button" onClick={() => startEdit(user)} className="text-emerald-300 hover:text-emerald-200">Editar</button><button type="button" onClick={() => void deleteUser(user)} className="text-rose-300 hover:text-rose-200">Eliminar</button></div></td>
            </tr>)}</tbody>
          </table>
        )}
      </div>
    </section>
  );
}
