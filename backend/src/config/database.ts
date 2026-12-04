import mysql, { type Pool, type PoolConnection } from "mysql2/promise";

let pool: Pool | null = null;

export function getDbPool(): Pool {
  if (!pool) {
    const isProduction = process.env.NODE_ENV === "production";
    pool = mysql.createPool({
      host: process.env.DB_HOST || (isProduction ? "" : "127.0.0.1"),
      port: Number(process.env.DB_PORT) || (isProduction ? 0 : 3306),
      user: process.env.DB_USER || (isProduction ? "" : "root"),
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || (isProduction ? "" : "checador_multisucursal"),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      timezone: "Z",
      dateStrings: false,
    });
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
