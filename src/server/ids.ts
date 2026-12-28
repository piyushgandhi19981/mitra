import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** 22 random base62 characters (about 130 bits): safe to expose in URLs, impossible to guess. */
export function newId(prefix: string): string {
  let out = "";
  while (out.length < 22) {
    for (const byte of randomBytes(32)) {
      // Reject values that would bias the distribution.
      if (byte < 248 && out.length < 22) out += ALPHABET[byte % 62];
    }
  }
  return `${prefix}_${out}`;
}
