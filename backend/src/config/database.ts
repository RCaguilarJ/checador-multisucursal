import mysql, { type Pool, type PoolConnection } from "mysql2/promise";

let pool: Pool | null = null;

export function getDbPool(): Pool {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DB_HOST || "127.0.0.1",
      port: Number(process.env.DB_PORT) || 3306,
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "checador_multisucursal",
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
  } catch (error) {
    console.error("[DB] Error al conectar con MySQL de WampServer:", error);
    return false;
  } finally {
    if (connection) {
      connection.release();
    }
  }
}