import { useEffect, useState } from "react";
import { EmployeeCheckView } from "./features/employee/EmployeeCheckView";
import { LoginView } from "./features/auth/LoginView";
import { UserManagement } from "./features/admin/UserManagement";
import { BranchManagement } from "./features/admin/BranchManagement";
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

  useEffect(() => {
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
  }, []);

  if (API_CONFIGURATION_ERROR) {
    return <main className="min-h-screen bg-black p-6 text-slate-100"><section className="mx-auto mt-16 max-w-xl rounded-2xl border border-amber-700 bg-neutral-950 p-6"><h1 className="text-lg font-bold">Falta configurar el servidor</h1><p className="mt-2 text-sm text-slate-300">{API_CONFIGURATION_ERROR}</p></section></main>;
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
        {!isAdmin && !isEmployee && (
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
  const [section, setSection] = useState<"overview" | "accounts" | "branches">("overview");
  return (
    <section className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label="Secciones de administración">
        <button type="button" onClick={() => setSection("overview")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "overview" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Resumen</button>
        <button type="button" onClick={() => setSection("accounts")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "accounts" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Cuentas de acceso</button>
        <button type="button" onClick={() => setSection("branches")} className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === "branches" ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300"}`}>Sucursales</button>
      </nav>
      {section === "accounts" ? <UserManagement apiUrl={API_URL} /> : section === "branches" ? <BranchManagement apiUrl={API_URL} /> : <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { name: "Restaurante Matriz", active: "8/10 en turno", alerts: "1 retraso" },
          { name: "Cafetería 1 - Centro", active: "3/3 en turno", alerts: "Sin avisos" },
          { name: "Cafetería 2 - Chapalita", active: "2/3 en turno", alerts: "1 salida pendiente" },
          { name: "Cafetería 3 - Tlaquepaque", active: "3/3 en turno", alerts: "Límite de 46 h: 2 avisos" },
        ].map((branch) => (
          <article key={branch.name} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <p className="text-xs text-slate-400">Centro de trabajo</p>
            <h2 className="text-sm font-bold text-white">{branch.name}</h2>
            <p className="text-lg font-semibold text-emerald-400">{branch.active}</p>
            <p className="text-xs text-amber-300">{branch.alerts}</p>
          </article>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-bold text-white">Registro de asistencia e integridad</h2>
        <p className="mt-1 text-xs text-slate-400">
          Cada registro incluye la hora oficial, la zona de fichaje, una fotografía y un código SHA-256.
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-4">Empleado</th><th className="py-2.5 pr-4">Centro</th>
                <th className="py-2.5 pr-4">Entrada</th><th className="py-2.5 pr-4">Zona de fichaje</th>
                <th className="py-2.5 pr-4">Horas semanales</th><th className="py-2.5">Código SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              <tr><td className="py-2.5 pr-4">Carlos Mendoza</td><td className="py-2.5 pr-4">Restaurante Matriz</td><td className="py-2.5 pr-4">15:02:11</td><td className="py-2.5 pr-4 text-emerald-400">Dentro (12 m)</td><td className="py-2.5 pr-4">38,5 h / 46 h</td><td className="py-2.5 font-mono text-slate-400">9f86d081...4c2a</td></tr>
              <tr><td className="py-2.5 pr-4">Valeria Ríos</td><td className="py-2.5 pr-4">Cafetería 1 - Centro</td><td className="py-2.5 pr-4">08:04:40</td><td className="py-2.5 pr-4 text-emerald-400">Dentro (6 m)</td><td className="py-2.5 pr-4 text-amber-300">45 h / 46 h</td><td className="py-2.5 font-mono text-slate-400">3e7b19c4...8d11</td></tr>
            </tbody>
          </table>
        </div>
      </section>
      </>}
    </section>
  );
}


