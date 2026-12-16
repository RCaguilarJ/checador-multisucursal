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
  workDays: number[];
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
};

type Branch = { id: number; name: string };
type FormValues = {
  employeeCode: string;
  fullName: string;
  email: string;
  password: string;
  role: ManagedUser["role"];
  branchId: string;
  workDays: number[];
  scheduledStartTime: string;
  scheduledEndTime: string;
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
  role: "EMPLOYEE",
  branchId: "",
  workDays: [],
  scheduledStartTime: "",
  scheduledEndTime: "",
};

function readToken() {
  return localStorage.getItem("token") || "";
}

export function UserManagement({ apiUrl }: { apiUrl: string }) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<FormValues>(emptyForm);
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
    setForm({
      employeeCode: user.employeeCode,
      fullName: user.fullName,
      email: user.email,
      password: "",
      role: user.role,
      branchId: user.branchId === null ? "" : String(user.branchId),
      workDays: user.workDays,
      scheduledStartTime: user.scheduledStartTime ?? "",
      scheduledEndTime: user.scheduledEndTime ?? "",
    });
    document.getElementById("account-form")?.scrollIntoView({ behavior: "smooth" });
  }

  function resetForm() {
    setEditingId(null);
    setForm(emptyForm);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.role === "EMPLOYEE" && form.workDays.length === 0) {
      setError("Selecciona al menos un día laborable para el empleado.");
      return;
    }
    if (
      form.role === "EMPLOYEE"
      && form.scheduledStartTime
      && form.scheduledStartTime === form.scheduledEndTime
    ) {
      setError("La hora de salida debe ser distinta de la hora de entrada.");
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
            workDays: form.role === "EMPLOYEE" ? form.workDays : [],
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
            <fieldset className="space-y-2 md:col-span-2">
              <legend className="text-xs text-slate-300">Días laborables</legend>
              <div className="flex flex-wrap gap-2">
                {WEEK_DAYS.map((day) => (
                  <label key={day.value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200">
                    <input
                      type="checkbox"
                      checked={form.workDays.includes(day.value)}
                      onChange={(event) => setForm({
                        ...form,
                        workDays: event.target.checked
                          ? [...form.workDays, day.value].sort((a, b) => a - b)
                          : form.workDays.filter((value) => value !== day.value),
                      })}
                      className="accent-emerald-500"
                    />
                    {day.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="space-y-1 text-xs text-slate-300">Hora de entrada
              <input required type="time" value={form.scheduledStartTime} onChange={(event) => setForm({ ...form, scheduledStartTime: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
            </label>
            <label className="space-y-1 text-xs text-slate-300">Hora de salida
              <input required type="time" value={form.scheduledEndTime} onChange={(event) => setForm({ ...form, scheduledEndTime: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
            </label>
            <p className="text-xs text-slate-500 md:col-span-2">El horario se aplicará a los días seleccionados. Si la salida es al día siguiente, ingresa una hora menor que la de entrada. Los cambios al editar la cuenta entrarán en vigor al día siguiente.</p>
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
              <td className="py-3 pr-3">{user.employeeCode}</td><td className="py-3 pr-3">{user.fullName}</td><td className="py-3 pr-3">{user.email}</td><td className="py-3 pr-3">{{ ADMIN: "Administrador", MANAGER: "Encargado", EMPLOYEE: "Empleado" }[user.role]}</td><td className="py-3 pr-3">{user.branchName ?? "Todos los centros"}</td><td className="py-3 pr-3">{user.role === "EMPLOYEE" && user.scheduledStartTime && user.scheduledEndTime ? <><span className="block">{user.scheduledStartTime}–{user.scheduledEndTime}</span><span className="text-xs text-slate-400">{user.workDays.map((day) => WEEK_DAYS.find((item) => item.value === day)?.label).filter(Boolean).join(", ")}</span></> : "—"}</td><td className="py-3 pr-3">{user.isActive ? "Activa" : "Desactivada"}</td>
              <td className="py-3"><div className="flex gap-2"><button type="button" onClick={() => startEdit(user)} className="text-emerald-300 hover:text-emerald-200">Editar</button><button type="button" onClick={() => void deleteUser(user)} className="text-rose-300 hover:text-rose-200">Eliminar</button></div></td>
            </tr>)}</tbody>
          </table>
        )}
      </div>
    </section>
  );
}
