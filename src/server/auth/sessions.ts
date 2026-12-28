import "server-only";
import { and, desc, eq, gt, lt, ne } from "drizzle-orm";
import type { SessionView } from "@/shared/types";
import { getDb } from "../db/client";
import { sessions, users } from "../db/schema";
import { keyedHash, randomToken } from "../security/crypto";
import type { RequestMeta } from "../security/audit";

const DAY = 24 * 60 * 60_000;
/** Hard limit: after this, sign in again no matter what. */
const ABSOLUTE_LIFETIME = { web: 30 * DAY, mobile: 90 * DAY };
/** Unused sessions end sooner. */
const IDLE_LIFETIME = { web: 7 * DAY, mobile: 30 * DAY };
const TOUCH_EVERY = 10 * 60_000;

export type UserRow = typeof users.$inferSelect;
export interface AuthContext {
  user: UserRow;
  sessionId: string;
}

const tokenHash = (token: string) => keyedHash("session", token);

export async function createSession(userId: string, kind: "web" | "mobile", meta: RequestMeta) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + ABSOLUTE_LIFETIME[kind]);
  const db = await getDb();
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date())));
  await db.insert(sessions).values({ id: tokenHash(token), userId, kind, expiresAt, userAgent: meta.userAgent.slice(0, 300), ipHash: meta.ipHash });
  return { token, expiresAt };
}

export async function readSession(token: string): Promise<AuthContext | null> {
  if (token.length < 20 || token.length > 100) return null;
  const db = await getDb();
  const id = tokenHash(token);
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;

  const idleFor = Date.now() - row.session.lastSeenAt.getTime();
  if (idleFor > IDLE_LIFETIME[row.session.kind]) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  if (idleFor > TOUCH_EVERY) await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, id));
  return { user: row.user, sessionId: id };
}

export async function endSession(userId: string, sessionId: string): Promise<boolean> {
  const db = await getDb();
  const removed = await db.delete(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId))).returning({ id: sessions.id });
  return removed.length > 0;
}

/** Signs the user out everywhere, optionally keeping the session making the request. */
export async function endAllSessions(userId: string, keepSessionId?: string): Promise<void> {
  const db = await getDb();
  await db.delete(sessions).where(keepSessionId ? and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)) : eq(sessions.userId, userId));
}

export async function listSessions(userId: string, currentId: string): Promise<SessionView[]> {
  const db = await getDb();
  const rows = await db.select().from(sessions).where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date()))).orderBy(desc(sessions.lastSeenAt));
  return rows.map((row) => ({
    id: row.id,
    current: row.id === currentId,
    kind: row.kind,
    device: describeDevice(row.userAgent, row.kind),
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
  }));
}

function describeDevice(userAgent: string, kind: "web" | "mobile"): string {
  const system = /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iOS" : /Windows/.test(userAgent) ? "Windows"
    : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : "";
  if (kind === "mobile") return `Mitra app${system ? ` on ${system}` : ""}`;
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome"
    : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  return `${browser}${system ? ` on ${system}` : ""}`;
}
