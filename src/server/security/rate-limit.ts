import "server-only";
import { lt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { rateLimits } from "../db/schema";
import { AppError } from "../errors";
import { keyedHash } from "./crypto";

/**
 * Fixed-window counters stored in the database, because serverless instances do not share memory.
 * Keys are hashed so the table never contains IP addresses or email addresses.
 */
const RULES = {
  loginPerAccount: { limit: 8, windowMs: 15 * 60_000 },
  loginPerIp: { limit: 30, windowMs: 15 * 60_000 },
  setupPerIp: { limit: 10, windowMs: 60 * 60_000 },
  // A family or a mobile network can share one address.
  signupPerIp: { limit: 20, windowMs: 60 * 60_000 },
  chat: { limit: 40, windowMs: 60_000 },
  stream: { limit: 120, windowMs: 60_000 },
  upload: { limit: 240, windowMs: 60_000 },
  keys: { limit: 30, windowMs: 60 * 60_000 },
  export: { limit: 6, windowMs: 60 * 60_000 },
  api: { limit: 600, windowMs: 60_000 },
} as const;

export type RateLimitRule = keyof typeof RULES;

export async function rateLimit(rule: RateLimitRule, subject: string): Promise<void> {
  const { limit, windowMs } = RULES[rule];
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const key = `${rule}:${keyedHash("rate-limit", subject)}`;
  const db = await getDb();
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });

  // Occasionally clear out expired windows; no separate cleanup job needed.
  if (Math.random() < 0.01) await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(Date.now() - 2 * 60 * 60_000)));

  if ((row?.count ?? 0) > limit) {
    const retryAfter = Math.ceil((windowStart.getTime() + windowMs - Date.now()) / 1000);
    throw new AppError("rate_limited", "Too many attempts. Please wait a little and try again.", 429, { retryAfter });
  }
}
