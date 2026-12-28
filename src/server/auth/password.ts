import "server-only";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { AppError } from "../errors";

/**
 * scrypt with OWASP's recommended strength (N=2^17, r=8, p=1, about 128 MB per hash).
 * It ships with Node, so there is no native dependency to break a deployment. Parameters are stored
 * in the hash, so they can be raised later without locking anyone out.
 */
const PARAMS = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 32;

function scrypt(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password.normalize("NFKC"), salt, KEY_LENGTH, { ...options, maxmem: 256 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, PARAMS);
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, expected] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !expected) return false;
  const key = await scrypt(password, Buffer.from(salt, "base64url"), { N: Number(N), r: Number(r), p: Number(p) });
  const target = Buffer.from(expected, "base64url");
  return target.length === key.length && timingSafeEqual(key, target);
}

/** A real hash of a random password, so unknown emails take as long to reject as wrong passwords. */
let decoy: Promise<string> | null = null;
export async function verifyAgainstDecoy(password: string): Promise<false> {
  decoy ??= hashPassword(randomBytes(24).toString("base64url"));
  await verifyPassword(password, await decoy);
  return false;
}

const COMMON = [
  "password", "passw0rd", "qwerty", "letmein", "welcome", "iloveyou", "admin", "abc123", "monkey", "dragon",
  "football", "cricket", "india123", "bharat", "mitra", "123456", "111111", "000000", "987654321", "krishna", "ganesh",
];

/** Neighbouring keys and plain sequences, forwards and backwards. */
const WALKS = ["qwertyuiopasdfghjklzxcvbnm", "abcdefghijklmnopqrstuvwxyz", "01234567890123456789", "1qaz2wsx3edc4rfv5tgb6yhn7ujm", "1q2w3e4r5t6y7u8i9o0p"].flatMap((walk) => [walk, [...walk].reverse().join("")]);

/** Length is what matters most; the rest only blocks the guesses attackers try first. */
export function assertStrongPassword(password: string, email: string, name = ""): void {
  const fail = (message: string) => {
    throw new AppError("weak_password", message, 422);
  };
  if (password.length < 10) fail("Use at least 10 characters. A short sentence works well.");
  if (password.length > 200) fail("Use at most 200 characters.");
  const lower = password.toLowerCase();
  if (new Set(lower).size < 5) fail("This password repeats too few characters. Please choose another.");
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  for (const personal of [local, name.toLowerCase().replace(/\s+/g, "")]) {
    if (personal.length >= 4 && lower.replace(/\s+/g, "").includes(personal)) fail("Do not include your name or email in the password.");
  }
  const plain = lower.replace(/[^a-z0-9]/g, "");
  const letters = plain.replace(/\d+$/, "");
  const isWalk = WALKS.some((walk) => (plain.length >= 6 && walk.includes(plain)) || (letters.length >= 6 && walk.includes(letters)));
  if (isWalk || COMMON.some((word) => lower === word || letters === word || plain === word.repeat(2))) {
    fail("This is one of the most commonly guessed passwords. Please choose another.");
  }
}
