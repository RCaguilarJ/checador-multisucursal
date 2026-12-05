import "dotenv/config";
import app from "./app.js";
import { validateRuntimeEnvironment } from "./config/environment.js";

try {
  validateRuntimeEnvironment();
} catch (error) {
  console.error(`[CONFIG] ${error instanceof Error ? error.message : "Configuración de producción no válida."}`);
  process.exit(1);
}

const configuredPort = process.env.PORT?.trim();
const PORT = configuredPort ? Number(configuredPort) : 3000;
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error("[CONFIG] PORT debe ser un número entero válido entre 1 y 65535.");
  process.exit(1);
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor escuchando en 0.0.0.0:${PORT}`);
});
