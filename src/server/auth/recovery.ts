import "server-only";
import { keyedHash, safeEqual } from "../security/crypto";
import type { UserRow } from "./sessions";

/**
 * Lets people reset a forgotten password without any email service. The code is not stored: it
 * follows from the account and its current password. So each new password makes a new code, and a
 * code that was used once is worthless afterwards.
 */

/** No i, l, o or u, so nothing can be misread. */
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const LENGTH = 16;

export function recoveryCode(user: Pick<UserRow, "id" | "passwordHash">): string {
  const bytes = Buffer.from(keyedHash("recovery-code", `${user.id}\n${user.passwordHash}`), "base64url").subarray(0, LENGTH);
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("").replace(/(.{4})(?=.)/g, "$1-");
}

/** Forgives capitals, spaces, missing dashes and the usual mix-ups when typing. */
const tidy = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/o/g, "0").replace(/[il]/g, "1");

export const isRecoveryCode = (user: Pick<UserRow, "id" | "passwordHash">, given: string): boolean => safeEqual(tidy(given), tidy(recoveryCode(user)));
