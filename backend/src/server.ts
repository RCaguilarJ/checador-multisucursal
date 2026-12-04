import "dotenv/config";
import app from "./app.js";
import { validateRuntimeEnvironment } from "./config/environment.js";

try {
  validateRuntimeEnvironment();
} catch (error) {
  console.error(`[CONFIG] ${error instanceof Error ? error.message : "Configuración de producción no válida."}`);
  process.exit(1);
}

const PORT = process.env.NODE_ENV === "production"
  ? Number(process.env.PORT)
  : Number(process.env.PORT) || 4000;
const HOST = process.env.NODE_ENV === "production"
  ? "0.0.0.0"
  : process.env.HOST || "0.0.0.0";

app.listen(PORT, HOST, () => {
  console.log(`Servidor escuchando en ${HOST}:${PORT}`);
});
