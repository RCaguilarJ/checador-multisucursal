import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import {
  InvalidCredentialsError,
  LoginFlowError,
  getJwtSecret,
  loginWithDependencies,
  type LoginDependencies,
  type LoginUserRow,
} from "../src/modules/auth/auth.service.ts";

type UserOverrides = {
  email?: string | null;
  password_hash?: string | null;
  is_active?: number | boolean;
};

function makeUser(overrides: UserOverrides = {}): LoginUserRow {
  return {
    id: 7,
    employee_code: "TEST-0007",
    full_name: "Usuario de prueba",
    email: "login-test@example.invalid",
    password_hash: "fake-hash",
    role: "EMPLOYEE",
    branch_id: null,
    branch_name: null,
    is_active: 1,
    ...overrides,
  } as LoginUserRow;
}

function makeDependencies(
  row: LoginUserRow | null,
  overrides: Partial<LoginDependencies> = {},
): LoginDependencies {
  return {
    findUserByEmail: async () => row,
    comparePassword: async () => true,
    createToken: () => "test-token-not-a-real-jwt",
    ...overrides,
  };
}

test("permite el login con correo válido y hash bcrypt correcto", async () => {
  const password = "password-only-for-this-test";
  const passwordHash = await bcrypt.hash(password, 4);
  const user = makeUser({ password_hash: passwordHash });
  let tokenWasCreated = false;

  const result = await loginWithDependencies("  login-test@example.invalid  ", password, makeDependencies(user, {
    async findUserByEmail(email) {
      assert.equal(email, "login-test@example.invalid");
      return user;
    },
    comparePassword: (candidate, hash) => bcrypt.compare(candidate, hash),
    createToken: () => {
      tokenWasCreated = true;
      return "test-token-not-a-real-jwt";
    },
  }));

  assert.equal(result.user.email, "login-test@example.invalid");
  assert.equal(result.token, "test-token-not-a-real-jwt");
  assert.equal(tokenWasCreated, true);
});

test("rechaza un correo inexistente como credenciales inválidas", async () => {
  await assert.rejects(
    loginWithDependencies("missing@example.invalid", "fake-password", makeDependencies(null)),
    InvalidCredentialsError,
  );
});

test("rechaza una contraseña incorrecta y no crea un JWT", async () => {
  let tokenWasCreated = false;
  await assert.rejects(
    loginWithDependencies("login-test@example.invalid", "wrong-password", makeDependencies(makeUser(), {
      comparePassword: async () => false,
      createToken: () => {
        tokenWasCreated = true;
        return "must-not-be-created";
      },
    })),
    InvalidCredentialsError,
  );
  assert.equal(tokenWasCreated, false);
});

test("rechaza usuarios inactivos sin comparar contraseñas", async () => {
  let compared = false;
  await assert.rejects(
    loginWithDependencies("login-test@example.invalid", "fake-password", makeDependencies(makeUser({ is_active: 0 }), {
      comparePassword: async () => {
        compared = true;
        return true;
      },
    })),
    InvalidCredentialsError,
  );
  assert.equal(compared, false);
});

test("trata password_hash NULL como credenciales inválidas", async () => {
  let compared = false;
  await assert.rejects(
    loginWithDependencies("login-test@example.invalid", "fake-password", makeDependencies(makeUser({ password_hash: null }), {
      comparePassword: async () => {
        compared = true;
        return true;
      },
    })),
    InvalidCredentialsError,
  );
  assert.equal(compared, false);
});

test("clasifica los errores de base de datos y conserva la etapa", async () => {
  const databaseError = Object.assign(new Error("Database unavailable"), { code: "ECONNREFUSED" });
  await assert.rejects(
    loginWithDependencies("login-test@example.invalid", "fake-password", makeDependencies(null, {
      findUserByEmail: async () => { throw databaseError; },
    })),
    (error: unknown) => error instanceof LoginFlowError
      && error.stage === "database_query"
      && error.originalError === databaseError,
  );
});

test("clasifica errores al generar el JWT como fallo interno", async () => {
  const jwtError = new Error("Token signing failed");
  await assert.rejects(
    loginWithDependencies("login-test@example.invalid", "fake-password", makeDependencies(makeUser(), {
      createToken: () => { throw jwtError; },
    })),
    (error: unknown) => error instanceof LoginFlowError
      && error.stage === "token_generation"
      && error.originalError === jwtError,
  );
});

test("clasifica la ausencia de JWT_SECRET como fallo interno de token", async () => {
  const previousSecret = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    await assert.rejects(
      loginWithDependencies("login-test@example.invalid", "fake-password", makeDependencies(makeUser(), {
        createToken: () => getJwtSecret(),
      })),
      (error: unknown) => error instanceof LoginFlowError
        && error.stage === "token_generation"
        && error.originalError instanceof Error
        && error.originalError.message.includes("JWT_SECRET"),
    );
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
