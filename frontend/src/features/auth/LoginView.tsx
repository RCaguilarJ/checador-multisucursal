import { useState, type FormEvent } from "react";
import logo from "../../images/logo.jpg";

type LoginViewProps = {
  onLogin: (email: string, password: string) => Promise<void>;
};

export function LoginView({ onLogin }: LoginViewProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(email, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se ha podido iniciar sesión.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-black text-slate-100 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-7 shadow-xl"
      >
        <header className="space-y-2 text-center">
          <img src={logo} alt="La Antigua Restaurante" className="mx-auto mb-4 h-36 w-36 rounded-full border border-neutral-700 object-cover shadow-lg" />
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
            Control de asistencia
          </p>
          <h1 className="text-2xl font-bold text-white">Iniciar sesión</h1>
          <p className="text-sm text-slate-400">Accede con tu correo y contraseña.</p>
        </header>

        <label className="block space-y-1.5 text-sm text-slate-300">
          <span>Correo electrónico</span>
          <input
            autoComplete="username"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>

        <label className="block space-y-1.5 text-sm text-slate-300">
          <span>Contraseña</span>
          <input
            autoComplete="current-password"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>

        {error && (
          <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
            {error}
          </p>
        )}

        <button
          className="w-full rounded-lg bg-emerald-500 px-4 py-3 font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-wait disabled:opacity-60"
          type="submit"
          disabled={submitting}
        >
          {submitting ? "Accediendo…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}



