import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { masterSecret } from "../env";
import { AppError } from "../errors";

/**
 * All keys are derived from one master secret with HKDF and a purpose label, so the key that
 * encrypts API credentials is never the key that hashes sessions.
 */
const keyCache = new Map<string, Buffer>();

function deriveKey(purpose: string): Buffer {
  const secret = masterSecret();
  if (!secret) throw new AppError("setup_required", "MITRA_SECRET is missing or shorter than 32 characters.", 503);
  const cacheKey = `${sha256(secret)}:${purpose}`;
  let key = keyCache.get(cacheKey);
  if (!key) {
    key = Buffer.from(hkdfSync("sha256", secret, "mitra/v1", purpose, 32));
    keyCache.set(cacheKey, key);
  }
  return key;
}

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** Keyed hash for values we must look up but never want to store in the clear (sessions, IPs). */
export const keyedHash = (purpose: string, value: string) =>
  createHmac("sha256", deriveKey(purpose)).update(value).digest("base64url");

/** Constant-time comparison that does not leak length. */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/**
 * AES-256-GCM. `context` is authenticated but not stored: a ciphertext copied to another user or
 * provider fails to decrypt.
 */
export function encryptSecret(plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey("secret-storage"), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function decryptSecret(token: string, context: string): string {
  const [version, iv, tag, body] = token.split(".");
  if (version !== "v1" || !iv || !tag || body === undefined) {
    throw new AppError("secret_unreadable", "This saved key could not be read. Please add it again.", 409);
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", deriveKey("secret-storage"), Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new AppError("secret_unreadable", "This saved key could not be read. MITRA_SECRET may have changed. Please add the key again.", 409);
  }
}
