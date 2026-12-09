import assert from "node:assert/strict";
import { test } from "node:test";
import { getDbPoolOptions } from "../src/config/database.ts";

test("no activa TLS si no se configura una CA", () => {
  const options = getDbPoolOptions({ NODE_ENV: "development" });
  assert.equal("ssl" in options, false);
});

test("en local ignora DB_* de producción y usa la base exportada de WAMP", () => {
  const options = getDbPoolOptions({
    NODE_ENV: "development",
    DB_HOST: "host-de-produccion.invalid",
    DB_USER: "usuario-de-produccion",
    DB_PASSWORD: "secreto-de-produccion",
    DB_NAME: "base_de_produccion",
  });

  assert.equal(options.host, "127.0.0.1");
  assert.equal(options.port, 3306);
  assert.equal(options.user, "root");
  assert.equal(options.password, "");
  assert.equal(options.database, "checador_multisucursal");
});

test("permite configurar la conexión local con LOCAL_DB_*", () => {
  const options = getDbPoolOptions({
    NODE_ENV: "development",
    LOCAL_DB_HOST: "localhost",
    LOCAL_DB_PORT: "3307",
    LOCAL_DB_USER: "wamp_user",
    LOCAL_DB_PASSWORD: "local-password",
    LOCAL_DB_NAME: "my_local_db",
  });

  assert.equal(options.host, "localhost");
  assert.equal(options.port, 3307);
  assert.equal(options.user, "wamp_user");
  assert.equal(options.password, "local-password");
  assert.equal(options.database, "my_local_db");
});

test("acepta una CA PEM con saltos de línea escapados", () => {
  const options = getDbPoolOptions({
    NODE_ENV: "development",
    LOCAL_DB_SSL_CA: "-----BEGIN CERTIFICATE-----\\ncertificado-prueba\\n-----END CERTIFICATE-----",
  });
  assert.deepEqual(options.ssl, {
    ca: "-----BEGIN CERTIFICATE-----\ncertificado-prueba\n-----END CERTIFICATE-----",
  });
});

test("no altera las credenciales al activar TLS", () => {
  const options = getDbPoolOptions({
    NODE_ENV: "production",
    DB_HOST: "db.example.invalid",
    DB_PORT: "3306",
    DB_USER: "test_user",
    DB_PASSWORD: "test-password",
    DB_NAME: "test_database",
    DB_SSL_CA: "test-ca",
  });

  assert.equal(options.host, "db.example.invalid");
  assert.equal(options.port, 3306);
  assert.equal(options.user, "test_user");
  assert.equal(options.password, "test-password");
  assert.equal(options.database, "test_database");
  assert.deepEqual(options.ssl, { ca: "test-ca" });
});
