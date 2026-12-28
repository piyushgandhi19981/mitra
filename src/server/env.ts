import "server-only";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Central place for configuration. Nothing else in the code base reads `process.env`
 * for secrets, which keeps "which secret is used where" easy to audit.
 */

const MIN_SECRET_LENGTH = 32;
const MIN_SETUP_CODE_LENGTH = 8;

export const dataDir = () => process.env.MITRA_DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".data");

export const isVercel = () => process.env.VERCEL === "1";
export const isProduction = () => process.env.NODE_ENV === "production";

/** True when the app runs on a server on the internet. It then needs its own database and secrets. */
export const isHosted = () => isVercel() || process.env.MITRA_HOSTED === "true";
/** True when other people could open the page (internet or home network), so the first account needs the setup code. */
export const isShared = () => isHosted() || process.env.MITRA_NETWORK === "true";

function looksLikePostgres(value: string | undefined): value is string {
  return !!value && /^postgres(ql)?:\/\//.test(value.trim());
}

/**
 * Vercel's storage integrations inject the connection string under slightly different names
 * (and allow a custom prefix), so accept the usual names first and then any "*DATABASE_URL".
 */
export function databaseUrl(): string | null {
  for (const name of ["DATABASE_URL", "POSTGRES_URL", "NEON_DATABASE_URL", "STORAGE_URL"]) {
    const value = process.env[name];
    if (looksLikePostgres(value)) return value.trim();
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (/(DATABASE|POSTGRES)_URL$/.test(name) && looksLikePostgres(value)) return value.trim();
  }
  return null;
}

let cachedLocalSecret: string | null = null;

/** The master secret every other key is derived from. Local installs generate one automatically. */
export function masterSecret(): string | null {
  const fromEnv = process.env.MITRA_SECRET?.trim();
  if (fromEnv) return fromEnv.length >= MIN_SECRET_LENGTH ? fromEnv : null;
  if (isHosted()) return null;
  if (cachedLocalSecret) return cachedLocalSecret;

  const file = path.join(dataDir(), "secret.key");
  if (existsSync(file)) {
    cachedLocalSecret = readFileSync(file, "utf8").trim();
  } else {
    mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
    cachedLocalSecret = randomBytes(48).toString("base64url");
    writeFileSync(file, cachedLocalSecret, { mode: 0o600 });
  }
  return cachedLocalSecret;
}

/** Proves that the person creating the first account is the person who deployed the app. */
export function setupCode(): string | null {
  const code = process.env.MITRA_SETUP_CODE?.trim();
  return code && code.length >= MIN_SETUP_CODE_LENGTH ? code : null;
}

/** Everyone may create an account of their own, unless the owner closes sign-up. */
export const signupsAllowed = () => process.env.MITRA_ALLOW_SIGNUPS?.trim().toLowerCase() !== "false";

export function githubOAuth(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Address of Ollama. Local models cannot be reached from Vercel, so there it is switched off. */
export function ollamaUrl(): string | null {
  if (isVercel()) return null;
  return (process.env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
}

export interface SetupItem {
  id: "database" | "secret" | "setupCode";
  ok: boolean;
}

export function setupItems(): SetupItem[] {
  if (!isHosted()) return [];
  return [
    { id: "database", ok: databaseUrl() !== null },
    { id: "secret", ok: masterSecret() !== null },
    { id: "setupCode", ok: setupCode() !== null },
  ];
}

export const setupComplete = () => setupItems().every((item) => item.ok);
