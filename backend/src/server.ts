import dotenv from "dotenv";
import { getSafeDatabaseDiagnostics, validateRuntimeEnvironment } from "./config/environment.js";

if (process.env.NODE_ENV !== "production") {
  dotenv.config();
}

try {
  validateRuntimeEnvironment();
} catch (error) {
  console.error(`[CONFIG] ${error instanceof Error ? error.message : "Configuración de producción no válida."}`);
  process.exit(1);
}

console.info("[DB] Configuración de conexión", getSafeDatabaseDiagnostics());

const configuredPort = process.env.PORT?.trim();
const PORT = configuredPort ? Number(configuredPort) : 3000;
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error("[CONFIG] PORT debe ser un número entero válido entre 1 y 65535.");
  process.exit(1);
}

async function startServer(): Promise<void> {
  const { default: app } = await import("./app.js");
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Servidor escuchando en 0.0.0.0:${PORT}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error("[STARTUP] No se pudo iniciar el servidor.", error);
  process.exitCode = 1;
});
