import assert from "node:assert/strict";
import { test } from "node:test";
import { getSafeDatabaseDiagnostics, validateRuntimeEnvironment } from "../src/config/environment.ts";

function makeProductionEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    FRONTEND_URL: "https://decisive-mediumpurple-lyrebird-95.hostingersite.com",
    PORT: "3000",
    DB_HOST: "srv.example.invalid",
    DB_PORT: "3306",
    DB_USER: "test_user",
    DB_PASSWORD: "test-password-not-for-logging",
    DB_NAME: "test_database",
    JWT_SECRET: "test-jwt-secret-with-at-least-32-characters",
    INTEGRITY_HMAC_SECRET: "test-hmac-secret-with-at-least-32-characters",
    ATTENDANCE_UPLOADS_DIR: "C:\\attendance-uploads",
  };
}

test("acepta las variables completas de producción", () => {
  assert.doesNotThrow(() => validateRuntimeEnvironment(makeProductionEnvironment()));
});

test("informa DB_HOST ausente sin incluir valores de otras variables", () => {
  const env = makeProductionEnvironment();
  delete env.DB_HOST;

  assert.throws(
    () => validateRuntimeEnvironment(env),
    (error: unknown) => error instanceof Error
      && error.message.includes("DB_HOST")
      && !error.message.includes("test-password-not-for-logging")
      && !error.message.includes("test_user"),
  );
});

test("rechaza DB_PORT no válido", () => {
  const env = makeProductionEnvironment();
  env.DB_PORT = "3306-invalid";

  assert.throws(
    () => validateRuntimeEnvironment(env),
    (error: unknown) => error instanceof Error && error.message.includes("DB_PORT"),
  );
});

test("requiere una ruta absoluta persistente para evidencia en producción", () => {
  const env = makeProductionEnvironment();
  env.ATTENDANCE_UPLOADS_DIR = "uploads";
  assert.throws(
    () => validateRuntimeEnvironment(env),
    (error: unknown) => error instanceof Error && error.message.includes("ATTENDANCE_UPLOADS_DIR"),
  );
});

test("diagnostica el hostname sin incluir credenciales de una URL", () => {
  const env = makeProductionEnvironment();
  env.DB_HOST = "mysql://dbuser:password-must-not-appear@db.example.invalid:3306/schema";

  const diagnostics = getSafeDatabaseDiagnostics(env);
  const serialized = JSON.stringify(diagnostics);
  assert.equal(diagnostics.DB_HOST, "db.example.invalid");
  assert.equal(diagnostics.DB_PORT, 3306);
  assert.equal(diagnostics.DB_USER, "test_user");
  assert.equal(diagnostics.DB_NAME, "test_database");
  assert.equal(diagnostics.NODE_ENV, "production");
  assert.equal(serialized.includes("password-must-not-appear"), false);
  assert.equal("DB_PASSWORD" in diagnostics, false);
});
