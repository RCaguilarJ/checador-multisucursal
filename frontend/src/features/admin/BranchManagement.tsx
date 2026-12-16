import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BranchLocationMap } from "./BranchLocationMap.js";

type Branch = { id: number; name: string; address: string; latitude: number; longitude: number; geofenceRadiusMeters: number; timezone: string; isActive: boolean };
type BranchForm = Omit<Branch, "id" | "isActive" | "latitude" | "longitude"> & { latitude: number | ""; longitude: number | ""; isActive: boolean };
const blank: BranchForm = { name: "", address: "", latitude: "", longitude: "", geofenceRadiusMeters: 50, timezone: "America/Mexico_City", isActive: true };
const timeZones = [
  ["America/Bahia_Banderas", "Bahía de Banderas"],
  ["America/Cancun", "Cancún"],
  ["America/Chihuahua", "Chihuahua"],
  ["America/Ciudad_Juarez", "Ciudad Juárez"],
  ["America/Hermosillo", "Hermosillo"],
  ["America/Matamoros", "Matamoros"],
  ["America/Mazatlan", "Mazatlán"],
  ["America/Merida", "Mérida"],
  ["America/Mexico_City", "Ciudad de México"],
  ["America/Monterrey", "Monterrey"],
  ["America/Ojinaga", "Ojinaga"],
  ["America/Tijuana", "Tijuana"],
] as const;
const token = () => localStorage.getItem("token") || "";

function parseCoordinates(value: string): { latitude: number; longitude: number } | null {
  const text = value.trim();
  const decoded = (() => {
    try { return decodeURIComponent(text); }
    catch { return text; }
  })();
  const pairPattern = /(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/;
  const candidates = [
    decoded.match(/@(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/),
    decoded.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/i),
  ];

  try {
    const url = new URL(decoded);
    for (const key of ["query", "q", "ll", "center"]) {
      const queryValue = url.searchParams.get(key);
      if (queryValue) candidates.push(queryValue.match(pairPattern));
    }
  } catch {
    // Pasted coordinates do not need to be a URL.
  }

  if (/^-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?$/.test(text)) {
    candidates.push(text.match(pairPattern));
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    const latitude = Number(candidate[1]);
    const longitude = Number(candidate[2]);
    if (Number.isFinite(latitude) && Math.abs(latitude) <= 90
      && Number.isFinite(longitude) && Math.abs(longitude) <= 180) {
      return { latitude, longitude };
    }
  }
  return null;
}

export function BranchManagement({ apiUrl }: { apiUrl: string }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<BranchForm>(blank);
  const [mapsLocation, setMapsLocation] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/branches`, { headers: { Authorization: `Bearer ${token()}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "No se han podido cargar las sucursales.");
      setBranches(data.branches);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se han podido cargar las sucursales."); }
    finally { setLoading(false); }
  }, [apiUrl]);

  useEffect(() => { void load(); }, [load]);

  function edit(branch: Branch) {
    setEditingId(branch.id);
    setForm({ name: branch.name, address: branch.address, latitude: branch.latitude, longitude: branch.longitude, geofenceRadiusMeters: branch.geofenceRadiusMeters, timezone: branch.timezone, isActive: branch.isActive });
    setMapsLocation("");
    setError(""); setNotice("");
    document.getElementById("branch-form")?.scrollIntoView({ behavior: "smooth" });
  }

  function reset() { setEditingId(null); setForm(blank); setMapsLocation(""); }

  function applyMapsLocation() {
    const coordinates = parseCoordinates(mapsLocation);
    if (!coordinates) {
      setError("No se encontraron coordenadas válidas. Pega latitud,longitud o un enlace completo de Google Maps con el punto seleccionado.");
      return;
    }
    setForm(current => ({ ...current, ...coordinates }));
    setError("");
    setNotice("Ubicación aplicada. Comprueba el pin en el mapa antes de guardar.");
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/branches${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ ...form, latitude: Number(form.latitude), longitude: Number(form.longitude) }),
      });
      const data = response.status === 204 ? null : await response.json();
      if (!response.ok) throw new Error(data?.message || "No se ha podido guardar la sucursal.");
      reset(); setNotice(editingId ? "Sucursal actualizada." : "Sucursal creada."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se ha podido guardar la sucursal."); }
    finally { setSaving(false); }
  }

  async function remove(branch: Branch) {
    if (!window.confirm(`¿Eliminar la sucursal «${branch.name}»? Si tiene cuentas o asistencias, se desactivará para conservar el historial.`)) return;
    setError(""); setNotice("");
    try {
      const response = await fetch(`${apiUrl}/api/v1/auth/branches/${branch.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token()}` } });
      const data = response.status === 204 ? null : await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || "No se ha podido eliminar la sucursal.");
      setNotice("Sucursal eliminada o desactivada."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se ha podido eliminar la sucursal."); }
  }

  const hasCoordinates = form.latitude !== "" && form.longitude !== "";
  const openMaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.address || `${form.latitude},${form.longitude}`)}`;

  return <section className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-5">
    <div><h2 className="text-lg font-bold text-white">Sucursales</h2><p className="mt-1 text-sm text-slate-400">Administra direcciones y ubicación para validar la zona de fichaje.</p></div>
    {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

    <form id="branch-form" onSubmit={save} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 md:grid-cols-2">
      <h3 className="md:col-span-2 text-sm font-semibold text-white">{editingId ? "Editar sucursal" : "Añadir sucursal"}</h3>
      <label className="space-y-1 text-xs text-slate-300">Nombre de la sucursal<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Dirección<input required value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="Calle, número, ciudad" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <div className="md:col-span-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-300">Ubicación de la sucursal en el mapa</p><a href={openMaps} target="_blank" rel="noreferrer" className="text-xs text-emerald-400 underline">Buscar dirección en Google Maps</a></div>
        <p className="text-xs text-slate-400">Haz clic en el punto exacto del mapa o arrastra el pin. El círculo muestra el radio autorizado para fichar; la ubicación se guardará en las coordenadas mostradas abajo.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input aria-label="Coordenadas o enlace de Google Maps" value={mapsLocation} onChange={e => setMapsLocation(e.target.value)} placeholder="20.6597, -103.3496 o enlace de Google Maps" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <button type="button" onClick={applyMapsLocation} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200">Aplicar ubicación</button>
        </div>
        <BranchLocationMap
          latitude={form.latitude}
          longitude={form.longitude}
          radiusMeters={form.geofenceRadiusMeters}
          onSelect={(latitude, longitude) => {
            setForm(current => ({ ...current, latitude, longitude }));
            setError("");
          }}
        />
        {!hasCoordinates && <p className="rounded-lg border border-slate-700 p-3 text-xs text-amber-200">Haz clic en el mapa para elegir la ubicación. No se asignará una ubicación predeterminada.</p>}
      </div>
      <label className="space-y-1 text-xs text-slate-300">Latitud<input required type="number" step="any" min="-90" max="90" value={form.latitude} onChange={e => setForm({ ...form, latitude: e.target.value === "" ? "" : Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Longitud<input required type="number" step="any" min="-180" max="180" value={form.longitude} onChange={e => setForm({ ...form, longitude: e.target.value === "" ? "" : Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Radio permitido para fichar (metros)<input required type="number" min="10" max="1000" value={form.geofenceRadiusMeters} onChange={e => setForm({ ...form, geofenceRadiusMeters: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Zona horaria de la sucursal
        <select required value={form.timezone} onChange={e => setForm({ ...form, timezone: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white">
          {!timeZones.some(([zone]) => zone === form.timezone) && <option value={form.timezone}>{form.timezone}</option>}
          {timeZones.map(([zone, city]) => <option key={zone} value={zone}>{city} ({zone})</option>)}
        </select>
        <span className="block text-slate-500">Se guardará como zona IANA y aplicará las reglas locales de horario de verano.</span>
      </label>
      {editingId && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} />Sucursal activa</label>}
      <div className="flex flex-wrap gap-2 md:col-span-2"><button disabled={saving} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear sucursal"}</button>{editingId && <button type="button" onClick={reset} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200">Cancelar</button>}</div>
    </form>

    {loading ? <p className="text-sm text-slate-400">Cargando sucursales…</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-slate-800 text-slate-400"><th className="py-2 pr-3">Sucursal</th><th className="py-2 pr-3">Dirección</th><th className="py-2 pr-3">Ubicación</th><th className="py-2 pr-3">Estado</th><th className="py-2">Acciones</th></tr></thead><tbody className="divide-y divide-slate-800 text-slate-200">{branches.map(branch => <tr key={branch.id}><td className="py-3 pr-3">{branch.name}<div className="text-xs text-slate-500">Radio: {branch.geofenceRadiusMeters} m</div></td><td className="py-3 pr-3">{branch.address}</td><td className="py-3 pr-3 font-mono text-xs">{branch.latitude.toFixed(6)}, {branch.longitude.toFixed(6)}</td><td className="py-3 pr-3">{branch.isActive ? "Activa" : "Inactiva"}</td><td className="py-3"><div className="flex gap-2"><button onClick={() => edit(branch)} className="text-emerald-400 underline">Editar</button><button onClick={() => void remove(branch)} className="text-rose-400 underline">Borrar</button></div></td></tr>)}</tbody></table></div>}
  </section>;
}
