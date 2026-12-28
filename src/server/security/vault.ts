import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { credentials } from "../db/schema";
import { newId } from "../ids";
import { decryptSecret, encryptSecret } from "./crypto";

/** The user's saved keys. They are encrypted for one user and one service and only opened when used. */

export interface Credential {
  service: string;
  hint: string;
  enabled: boolean;
  meta: Record<string, unknown>;
  /** Decrypts the secret. Kept as a function so a listing never holds plain keys. */
  open(): string;
}

const contextOf = (userId: string, service: string) => `credential:${userId}:${service}`;
const owned = (userId: string, service: string) => and(eq(credentials.userId, userId), eq(credentials.service, service));

export async function readCredentials(userId: string, services: string[]): Promise<Map<string, Credential>> {
  const db = await getDb();
  const rows = await db.select().from(credentials).where(and(eq(credentials.userId, userId), inArray(credentials.service, services)));
  return new Map(rows.map((row) => [row.service, { service: row.service, hint: row.hint, enabled: row.enabled, meta: row.meta, open: () => decryptSecret(row.secret, contextOf(userId, row.service)) }]));
}

export const readCredential = async (userId: string, service: string): Promise<Credential | null> => (await readCredentials(userId, [service])).get(service) ?? null;

export async function saveCredential(userId: string, service: string, input: { secret: string; hint?: string; enabled?: boolean; meta?: Record<string, unknown> }): Promise<void> {
  const values = {
    secret: encryptSecret(input.secret, contextOf(userId, service)),
    hint: input.hint ?? `…${input.secret.slice(-4)}`,
    enabled: input.enabled ?? true,
    meta: input.meta ?? {},
  };
  const db = await getDb();
  await db
    .insert(credentials)
    .values({ id: newId("cred"), userId, service, ...values })
    .onConflictDoUpdate({ target: [credentials.userId, credentials.service], set: { ...values, updatedAt: new Date() } });
}

/** Changes settings of a saved key without touching the key. Returns false when there is none. */
export async function updateCredential(userId: string, service: string, patch: { enabled?: boolean; meta?: Record<string, unknown> }): Promise<boolean> {
  const db = await getDb();
  const rows = await db.update(credentials).set({ ...patch, updatedAt: new Date() }).where(owned(userId, service)).returning({ id: credentials.id });
  return rows.length > 0;
}

export async function deleteCredential(userId: string, service: string): Promise<boolean> {
  const db = await getDb();
  return (await db.delete(credentials).where(owned(userId, service)).returning({ id: credentials.id })).length > 0;
}
