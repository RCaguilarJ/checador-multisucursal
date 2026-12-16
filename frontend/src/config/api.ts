const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

export const API_CONFIGURATION_ERROR = !configuredApiUrl && !import.meta.env.DEV
  ? "Falta configurar VITE_API_URL con la URL pública del backend."
  : null;

export const API_URL = (
  import.meta.env.DEV ? "http://localhost:4000" : configuredApiUrl || ""
).replace(/\/+$/, "");

export function apiEndpoint(path: string): string {
  if (!API_URL) throw new Error(API_CONFIGURATION_ERROR || "No se ha configurado la URL de la API.");
  return `${API_URL}/${path.replace(/^\/+/, "")}`;
}
