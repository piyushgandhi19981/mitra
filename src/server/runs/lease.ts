import "server-only";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { ACTIVE_RUN_STATUSES } from "@/shared/types";
import { getDb } from "../db/client";
import { runs } from "../db/schema";
import { randomToken } from "../security/crypto";

/**
 * Only one process may advance a run at a time. It holds a lease in the database and renews it every
 * few seconds; if the process dies, the lease runs out and the next visitor continues the work.
 */

const LEASE_SECONDS = 30;
const leaseEnd = sql`now() + make_interval(secs => ${LEASE_SECONDS})`;

export async function acquireLease(userId: string, runId: string): Promise<string | null> {
  const token = randomToken(12);
  const db = await getDb();
  const rows = await db
    .update(runs)
    .set({ leaseToken: token, leaseUntil: leaseEnd, status: "running", updatedAt: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId), inArray(runs.status, ACTIVE_RUN_STATUSES), or(isNull(runs.leaseUntil), lt(runs.leaseUntil, sql`now()`))))
    .returning({ id: runs.id });
  return rows.length ? token : null;
}

export interface Beat {
  held: boolean;
  control: "pause" | "cancel" | null;
}

/** Renews the lease, records working time and picks up a pause or cancel request. */
export async function renewLease(runId: string, token: string, workedMs: number): Promise<Beat> {
  const db = await getDb();
  const [row] = await db
    .update(runs)
    .set({ leaseUntil: leaseEnd, updatedAt: new Date(), activeMs: sql`${runs.activeMs} + ${Math.round(workedMs)}` })
    .where(and(eq(runs.id, runId), eq(runs.leaseToken, token)))
    .returning({ control: runs.control });
  return { held: row !== undefined, control: row?.control ?? null };
}

export async function releaseLease(runId: string, token: string, workedMs: number): Promise<void> {
  const db = await getDb();
  await db
    .update(runs)
    .set({ leaseToken: null, leaseUntil: null, updatedAt: new Date(), activeMs: sql`${runs.activeMs} + ${Math.round(workedMs)}` })
    .where(and(eq(runs.id, runId), eq(runs.leaseToken, token)));
}
