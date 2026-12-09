import { isIP } from "node:net";

const REQUIRED_PRODUCTION_VARIABLES = [
  "FRONTEND_URL",
  "DB_HOST",
  "DB_PORT",
  "DB_USER",
  "DB_PASSWORD",
  "DB_NAME",
  "JWT_SECRET",
  "INTEGRITY_HMAC_SECRET",
] as const;

export function validateRuntimeEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== "production") return;

  const missing = REQUIRED_PRODUCTION_VARIABLES.filter((name) => !env[name]?.trim());
  const invalid: string[] = [];

  if (env.JWT_SECRET && env.JWT_SECRET.length < 32) invalid.push("JWT_SECRET (minimum 32 characters)");
  if (env.INTEGRITY_HMAC_SECRET && env.INTEGRITY_HMAC_SECRET.length < 32) invalid.push("INTEGRITY_HMAC_SECRET (minimum 32 characters)");

  const dbPortValue = env.DB_PORT?.trim();
  const dbPort = Number(dbPortValue);
  if (dbPortValue && (!/^\d+$/.test(dbPortValue) || !Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535)) {
    invalid.push("DB_PORT (invalid port number)");
  }

  const frontendUrl = env.FRONTEND_URL;
  if (frontendUrl) {
    try {
      const parsed = new URL(frontendUrl);
      if (parsed.protocol !== "https:" || parsed.origin !== frontendUrl.replace(/\/$/, "")) {
        invalid.push("FRONTEND_URL (must be an HTTPS origin without a path)");
      }
    } catch {
      invalid.push("FRONTEND_URL (invalid HTTPS origin)");
    }
  }

  if (missing.length || invalid.length) {
    const details = [
      ...(missing.length ? [`Faltan: ${missing.join(", ")}`] : []),
      ...(invalid.length ? [`Revisar: ${invalid.join(", ")}`] : []),
    ];
    throw new Error(`Production configuration is incomplete. ${details.join(". ")}.`);
  }
}

export function getSafeDatabaseDiagnostics(env: NodeJS.ProcessEnv = process.env) {
  const configuredHost = env.DB_HOST?.trim();
  let host = "[no configurado]";
  if (configuredHost) {
    if (isIP(configuredHost)) {
      host = configuredHost;
    } else {
      try {
        const parsedHost = new URL(configuredHost.includes("://") ? configuredHost : `tcp://${configuredHost}`);
        host = parsedHost.hostname || "[inválido]";
      } catch {
        host = "[inválido]";
      }
    }
  }

  const configuredPort = env.DB_PORT?.trim();
  const portValue = Number(configuredPort);
  const port = configuredPort && /^\d+$/.test(configuredPort) && Number.isInteger(portValue) && portValue > 0 && portValue <= 65535
    ? portValue
    : "[no válido]";

  return {
    DB_HOST: host,
    DB_PORT: port,
    DB_USER: env.DB_USER?.trim() || "[no configurado]",
    DB_NAME: env.DB_NAME?.trim() || "[no configurado]",
    NODE_ENV: env.NODE_ENV || "[no configurado]",
  };
}

export function getIntegrityHmacSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.INTEGRITY_HMAC_SECRET;
  if (!secret) throw new Error("INTEGRITY_HMAC_SECRET is not configured.");
  if (env.NODE_ENV === "production" && secret.length < 32) {
    throw new Error("INTEGRITY_HMAC_SECRET must contain at least 32 characters in production.");
  }
  return secret;
}
