import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BranchLocationMap } from "./BranchLocationMap.js";

type Branch = { id: number; name: string; address: string; latitude: number; longitude: number; geofenceRadiusMeters: number; timezone: string; isActive: boolean };
type BranchForm = Omit<Branch, "id" | "isActive" | "latitude" | "longitude"> & { latitude: number | ""; longitude: number | ""; isActive: boolean };
type AddressSearchResult = { lat: string; lon: string; display_name: string };
type Coordinates = { latitude: number; longitude: number };
type ParsedMapsLink = { coordinates: Coordinates; isExactPin: boolean } | { address: string } | null;
const blank: BranchForm = { name: "", address: "", latitude: "", longitude: "", geofenceRadiusMeters: 50, timezone: "America/Mexico_City", isActive: true };
const addressSearchCache = new Map<string, AddressSearchResult[]>();
let lastAddressSearchAt = 0;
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

function validCoordinates(latitudeValue: string, longitudeValue: string): Coordinates | null {
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}

function parseCoordinatePair(value: string): Coordinates | null {
  const match = value.match(/(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  return match ? validCoordinates(match[1], match[2]) : null;
}

function parseGoogleMapsLink(value: string): ParsedMapsLink {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.toLowerCase();
  if (host !== "google.com" && !host.endsWith(".google.com")
    && host !== "goo.gl" && host !== "maps.app.goo.gl") return null;

  let decodedUrl = url.href;
  try { decodedUrl = decodeURIComponent(decodedUrl); }
  catch { /* Keep the original URL if it contains invalid escape sequences. */ }

  const exactPin = decodedUrl.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/i);
  if (exactPin) {
    const coordinates = validCoordinates(exactPin[1], exactPin[2]);
    if (coordinates) return { coordinates, isExactPin: true };
  }

  for (const [key, isExactPin] of [
    ["query", true],
    ["q", true],
    ["destination", true],
    ["daddr", true],
    ["ll", false],
    ["center", false],
  ] as const) {
    const parameter = url.searchParams.get(key);
    if (!parameter) continue;
    const coordinates = parseCoordinatePair(parameter);
    if (coordinates) return { coordinates, isExactPin };
  }

  const mapCenter = decodedUrl.match(/@(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (mapCenter) {
    const coordinates = validCoordinates(mapCenter[1], mapCenter[2]);
    if (coordinates) return { coordinates, isExactPin: false };
  }

  for (const key of ["query", "q"]) {
    const address = url.searchParams.get(key)?.trim();
    if (address && !/^place_id:/i.test(address)) return { address };
  }

  return null;
}

function isAddressSearchResult(value: unknown): value is AddressSearchResult {
  return typeof value === "object" && value !== null
    && "lat" in value && typeof value.lat === "string"
    && "lon" in value && typeof value.lon === "string"
    && "display_name" in value && typeof value.display_name === "string";
}

async function searchAddress(query: string): Promise<AddressSearchResult[]> {
  const normalizedQuery = query.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const cachedResults = addressSearchCache.get(normalizedQuery);
  if (cachedResults) return cachedResults;

  const waitMs = Math.max(0, 1000 - (Date.now() - lastAddressSearchAt));
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
  lastAddressSearchAt = Date.now();

  const params = new URLSearchParams({
    q: query.trim(),
    format: "jsonv2",
    addressdetails: "1",
    limit: "5",
    countrycodes: "mx",
    "accept-language": "es",
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { Accept: "application/json" },
    referrerPolicy: "strict-origin-when-cross-origin",
  });
  if (response.status === 429) {
    throw new Error("El servicio de mapas está ocupado. Espera un momento e inténtalo de nuevo.");
  }
  if (!response.ok) {
    throw new Error("No se pudo buscar la dirección en OpenStreetMap. Inténtalo más tarde.");
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data)) {
    throw new Error("El servicio de mapas devolvió una respuesta no válida.");
  }
  const results = data.filter(isAddressSearchResult);
  addressSearchCache.set(normalizedQuery, results);
  return results;
}

export function BranchManagement({ apiUrl }: { apiUrl: string }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<BranchForm>(blank);
  const [addressResults, setAddressResults] = useState<AddressSearchResult[]>([]);
  const [mapsUrl, setMapsUrl] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchingAddress, setSearchingAddress] = useState(false);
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
    setAddressResults([]);
    setError(""); setNotice("");
    document.getElementById("branch-form")?.scrollIntoView({ behavior: "smooth" });
  }

  function reset() { setEditingId(null); setForm(blank); setAddressResults([]); setMapsUrl(""); }

  async function searchBranchAddress() {
    const query = form.address.trim();
    if (!query) {
      setError("Escribe la dirección de la sucursal antes de buscarla en el mapa.");
      return;
    }
    setSearchingAddress(true);
    setAddressResults([]);
    setError("");
    setNotice("");
    try {
      const results = await searchAddress(query);
      setAddressResults(results);
      if (results.length === 0) {
        setNotice("No encontramos esa dirección. Prueba con calle, número, localidad y estado; también puedes colocar el pin manualmente.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo buscar la dirección.");
    } finally {
      setSearchingAddress(false);
    }
  }

  async function locateGoogleMapsLink() {
    const parsed = parseGoogleMapsLink(mapsUrl);
    if (!parsed) {
      setError("No se pudieron leer coordenadas de este enlace. Los enlaces cortos de Google Maps no incluyen el punto; pega un enlace completo del marcador o usa la búsqueda por dirección.");
      return;
    }

    setSearchingAddress(true);
    setAddressResults([]);
    setError("");
    setNotice("");
    try {
      if ("coordinates" in parsed) {
        setForm(current => ({ ...current, ...parsed.coordinates }));
        setNotice(parsed.isExactPin
          ? "Se ubicó el pin del enlace. Verifica la entrada exacta en el mapa antes de guardar."
          : "Se ubicó el centro del mapa del enlace. El enlace no incluía un pin; arrástralo a la entrada exacta antes de guardar.");
        return;
      }

      const results = await searchAddress(parsed.address);
      setAddressResults(results);
      if (results.length === 0) {
        setNotice("No encontramos esa dirección del enlace. Prueba la búsqueda por dirección o coloca el pin manualmente.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo ubicar el enlace de Google Maps.");
    } finally {
      setSearchingAddress(false);
    }
  }

  function selectAddressResult(result: AddressSearchResult) {
    const latitude = Number(result.lat);
    const longitude = Number(result.lon);
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90
      || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      setError("El resultado del mapa contiene coordenadas no válidas.");
      return;
    }
    setForm(current => ({ ...current, latitude, longitude }));
    setAddressResults([]);
    setError("");
    setNotice("Punto aproximado seleccionado. Verifica la entrada exacta y ajusta el pin arrastrándolo antes de guardar.");
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setError(""); setNotice("");
    if (
      typeof form.latitude !== "number" ||
      typeof form.longitude !== "number" ||
      !Number.isFinite(form.latitude) ||
      !Number.isFinite(form.longitude) ||
      Math.abs(form.latitude) > 90 ||
      Math.abs(form.longitude) > 180
    ) {
      setError("Selecciona la ubicación en el mapa o ubica un enlace antes de guardar la sucursal.");
      return;
    }
    setSaving(true);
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

  const hasCoordinates =
    typeof form.latitude === "number" &&
    typeof form.longitude === "number" &&
    Number.isFinite(form.latitude) &&
    Number.isFinite(form.longitude) &&
    Math.abs(form.latitude) <= 90 &&
    Math.abs(form.longitude) <= 180;
  const openMaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.address || `${form.latitude},${form.longitude}`)}`;

  return <section className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-5">
    <div><h2 className="text-lg font-bold text-white">Sucursales</h2><p className="mt-1 text-sm text-slate-400">Administra direcciones y ubicación para validar la zona de fichaje.</p></div>
    {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

    <form id="branch-form" onSubmit={save} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 md:grid-cols-2">
      <h3 className="md:col-span-2 text-sm font-semibold text-white">{editingId ? "Editar sucursal" : "Añadir sucursal"}</h3>
      <label className="space-y-1 text-xs text-slate-300">Nombre de la sucursal<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Dirección<input required value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="La Antigua, Acequia 11, Ameca, Jalisco" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <div className="md:col-span-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-300">Ubicación de la sucursal en el mapa</p><a href={openMaps} target="_blank" rel="noreferrer" className="text-xs text-emerald-400 underline">Buscar dirección en Google Maps</a></div>
        <p className="text-xs text-slate-400">Haz clic en el punto exacto del mapa o arrastra el pin. También puedes buscar la dirección o ubicar un enlace de Google Maps. El círculo muestra el radio autorizado para fichar.</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-xs text-slate-400">La búsqueda envía esta dirección a OpenStreetMap. El resultado puede ser aproximado; confirma la entrada exacta arrastrando el pin.</p>
          <button type="button" disabled={searchingAddress || !form.address.trim()} onClick={() => void searchBranchAddress()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 disabled:opacity-50">
            {searchingAddress ? "Buscando…" : "Buscar dirección"}
          </button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input aria-label="Enlace de Google Maps" value={mapsUrl} onChange={e => setMapsUrl(e.target.value)} placeholder="Pega aquí el enlace completo del pin de Google Maps" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <button type="button" disabled={searchingAddress || !mapsUrl.trim()} onClick={() => void locateGoogleMapsLink()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 disabled:opacity-50">
            {searchingAddress ? "Buscando…" : "Ubicar enlace"}
          </button>
        </div>
        {addressResults.length > 0 && <ul aria-label="Resultados de búsqueda de dirección" className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-700 p-2">
          {addressResults.map(result => <li key={`${result.lat},${result.lon}`}>
            <button type="button" onClick={() => selectAddressResult(result)} className="w-full rounded-md px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800">{result.display_name}</button>
          </li>)}
        </ul>}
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
      <label className="space-y-1 text-xs text-slate-300">Radio permitido para fichar (metros)<input required type="number" min="10" max="1000" value={form.geofenceRadiusMeters} onChange={e => setForm({ ...form, geofenceRadiusMeters: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-slate-300">Zona horaria de la sucursal
        <select required value={form.timezone} onChange={e => setForm({ ...form, timezone: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white">
          {!timeZones.some(([zone]) => zone === form.timezone) && <option value={form.timezone}>{form.timezone}</option>}
          {timeZones.map(([zone, city]) => <option key={zone} value={zone}>{city} ({zone})</option>)}
        </select>
        <span className="block text-slate-500">Se guardará como zona IANA y aplicará las reglas locales de horario de verano.</span>
      </label>
      {editingId && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} />Sucursal activa</label>}
      <div className="flex flex-wrap gap-2 md:col-span-2"><button disabled={saving || !hasCoordinates} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear sucursal"}</button>{editingId && <button type="button" onClick={reset} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200">Cancelar</button>}</div>
    </form>

    {loading ? <p className="text-sm text-slate-400">Cargando sucursales…</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-slate-800 text-slate-400"><th className="py-2 pr-3">Sucursal</th><th className="py-2 pr-3">Dirección</th><th className="py-2 pr-3">Mapa</th><th className="py-2 pr-3">Estado</th><th className="py-2">Acciones</th></tr></thead><tbody className="divide-y divide-slate-800 text-slate-200">{branches.map(branch => <tr key={branch.id}><td className="py-3 pr-3">{branch.name}<div className="text-xs text-slate-500">Radio: {branch.geofenceRadiusMeters} m</div></td><td className="py-3 pr-3">{branch.address}</td><td className="py-3 pr-3"><a href={`https://www.google.com/maps/search/?api=1&query=${branch.latitude},${branch.longitude}`} target="_blank" rel="noreferrer" className="text-emerald-400 underline">Ver ubicación</a></td><td className="py-3 pr-3">{branch.isActive ? "Activa" : "Inactiva"}</td><td className="py-3"><div className="flex gap-2"><button onClick={() => edit(branch)} className="text-emerald-400 underline">Editar</button><button onClick={() => void remove(branch)} className="text-rose-400 underline">Borrar</button></div></td></tr>)}</tbody></table></div>}
  </section>;
}
