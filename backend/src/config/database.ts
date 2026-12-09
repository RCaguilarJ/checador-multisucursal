import mysql, { type Pool, type PoolConnection } from "mysql2/promise";

let pool: Pool | null = null;

export function resetDbPoolForTests(): void {
  pool = null;
}

export function getDbPoolOptions(env: NodeJS.ProcessEnv = process.env) {
  const isProduction = env.NODE_ENV === "production";
  // En desarrollo se usan variables separadas para impedir que un .env con
  // credenciales de Hostinger intente conectarse a la instancia MySQL local.
  const ca = (isProduction ? env.DB_SSL_CA : env.LOCAL_DB_SSL_CA)?.replace(/\\n/g, "\n").trim();
  return {
    host: isProduction ? env.DB_HOST!.trim() : env.LOCAL_DB_HOST?.trim() || "127.0.0.1",
    port: isProduction ? Number(env.DB_PORT) : Number(env.LOCAL_DB_PORT) || 3306,
    user: isProduction ? env.DB_USER!.trim() : env.LOCAL_DB_USER?.trim() || "root",
    password: isProduction ? env.DB_PASSWORD! : env.LOCAL_DB_PASSWORD || "",
    database: isProduction ? env.DB_NAME!.trim() : env.LOCAL_DB_NAME?.trim() || "checador_multisucursal",
    ...(ca ? { ssl: { ca } } : {}),
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    timezone: "Z" as const,
    dateStrings: false,
  };
}

export function getDbPool(): Pool {
  if (!pool) {
    pool = mysql.createPool(getDbPoolOptions());
  }
  return pool;
}

export async function testDbConnection(): Promise<boolean> {
  let connection: PoolConnection | undefined;
  try {
    connection = await getDbPool().getConnection();
    await connection.ping();
    return true;
  } catch {
    console.error("[DB] No se pudo conectar con MySQL.");
    return false;
  } finally {
    if (connection) {
      connection.release();
    }
  }
}
