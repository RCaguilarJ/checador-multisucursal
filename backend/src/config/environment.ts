const REQUIRED_PRODUCTION_VARIABLES = [
  "PORT",
  "FRONTEND_URL",
  "DB_HOST",
  "DB_PORT",
  "DB_USER",
  "DB_PASSWORD",
  "DB_NAME",
  "JWT_SECRET",
  "INTEGRITY_HMAC_SECRET",
] as const;

export function validateRuntimeEnvironment(): void {
  if (process.env.NODE_ENV !== "production") return;

  const missing = REQUIRED_PRODUCTION_VARIABLES.filter((name) => !process.env[name]?.trim());
  const invalid: string[] = [];

  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) invalid.push("JWT_SECRET (minimum 32 characters)");
  if (process.env.INTEGRITY_HMAC_SECRET && process.env.INTEGRITY_HMAC_SECRET.length < 32) invalid.push("INTEGRITY_HMAC_SECRET (minimum 32 characters)");

  const port = Number(process.env.PORT);
  if (process.env.PORT && (!Number.isInteger(port) || port < 1 || port > 65535)) invalid.push("PORT (invalid port number)");

  const dbPort = Number(process.env.DB_PORT);
  if (process.env.DB_PORT && (!Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535)) invalid.push("DB_PORT (invalid port number)");

  const frontendUrl = process.env.FRONTEND_URL;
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

export function getIntegrityHmacSecret(): string {
  const secret = process.env.INTEGRITY_HMAC_SECRET;
  if (!secret) throw new Error("INTEGRITY_HMAC_SECRET is not configured.");
  if (process.env.NODE_ENV === "production" && secret.length < 32) {
    throw new Error("INTEGRITY_HMAC_SECRET must contain at least 32 characters in production.");
  }
  return secret;
}
