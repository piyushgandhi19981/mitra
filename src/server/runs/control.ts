import "server-only";
import { and, count, desc, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { FINISHED_RUN_STATUSES, type ApprovalView, type RunSummary, type RunView } from "@/shared/types";
import { getDb } from "../db/client";
import { approvals, runEvents, runs } from "../db/schema";
import { AppError, notFound } from "../errors";
import { audit, type RequestMeta } from "../security/audit";
import { approvalView, runSummary, runView, type RunRow } from "./views";

/** What the user can do to a run from outside: pause, stop, continue, and decide on approvals. */

export const controlSchema = z.object({
  action: z.enum(["pause", "resume", "cancel"]),
  /** Continue with another model, for example after an allowance ran out. */
  model: z.string().max(200).regex(/^(auto|[a-z0-9-]+\/.+)$/).optional(),
});

export const decisionSchema = z.object({ decision: z.enum(["approve", "deny"]) });

export async function getRun(userId: string, id: string): Promise<RunRow> {
  const db = await getDb();
  const [row] = await db.select().from(runs).where(and(eq(runs.id, id), eq(runs.userId, userId))).limit(1);
  if (!row) throw notFound("Task");
  return row;
}

export async function listRuns(userId: string, limit = 60): Promise<RunSummary[]> {
  const db = await getDb();
  return (await db.select().from(runs).where(eq(runs.userId, userId)).orderBy(desc(runs.createdAt)).limit(limit)).map(runSummary);
}

const noteEvent = async (runId: string, type: string, data: Record<string, unknown> = {}) => {
  const db = await getDb();
  await db.insert(runEvents).values({ runId, type, data });
};

/** True while some process is working on the run right now. */
const isHeld = sql`${runs.leaseUntil} is not null and ${runs.leaseUntil} > now()`;

export async function controlRun(userId: string, id: string, input: z.output<typeof controlSchema>): Promise<RunView> {
  const run = await getRun(userId, id);
  const db = await getDb();
  const mine = and(eq(runs.id, id), eq(runs.userId, userId));

  if (input.action === "resume") {
    if (run.status === "completed" || run.status === "cancelled") throw new AppError("bad_state", "This task is already finished.", 409);
    await db
      .update(runs)
      .set({ status: sql`case when ${runs.status} = 'running' then ${runs.status} else 'queued' end`, control: null, error: null, finishedAt: null, updatedAt: new Date(), ...(input.model ? { modelPreference: input.model } : {}) })
      .where(mine);
    if (run.status !== "queued" && run.status !== "running") await noteEvent(id, "resumed");
    return runView(await getRun(userId, id));
  }

  if (FINISHED_RUN_STATUSES.includes(run.status)) return runView(run);
  if (input.action === "pause" && run.status !== "queued" && run.status !== "running") return runView(run);
  // A process that is working on the run sees the request within two seconds and stops cleanly.
  const asked = await db.update(runs).set({ control: input.action, updatedAt: new Date() }).where(and(mine, isHeld)).returning({ id: runs.id });
  if (!asked.length) {
    const stopped = input.action === "pause" ? { status: "paused" as const } : { status: "cancelled" as const, finishedAt: new Date(), draft: "" };
    const done = await db.update(runs).set({ ...stopped, control: null, updatedAt: new Date() }).where(and(mine, notInArray(runs.status, FINISHED_RUN_STATUSES))).returning({ id: runs.id });
    if (done.length) await noteEvent(id, input.action === "pause" ? "paused" : "cancelled");
  }
  return runView(await getRun(userId, id));
}

export async function pendingApprovals(userId: string): Promise<ApprovalView[]> {
  const db = await getDb();
  const rows = await db
    .select({ approval: approvals })
    .from(approvals)
    .innerJoin(runs, eq(runs.id, approvals.runId))
    .where(and(eq(approvals.userId, userId), eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date()), eq(runs.status, "waiting_approval")))
    .orderBy(desc(approvals.createdAt))
    .limit(50);
  return rows.map((row) => approvalView(row.approval));
}

/** Records the user's decision once. When nothing else is waiting, the run may continue. */
export async function decide(userId: string, approvalId: string, decision: "approve" | "deny", request: RequestMeta): Promise<{ approval: ApprovalView; run: RunView }> {
  const db = await getDb();
  const [row] = await db
    .update(approvals)
    .set({ status: decision === "approve" ? "approved" : "denied", decidedAt: new Date() })
    .where(and(eq(approvals.id, approvalId), eq(approvals.userId, userId), eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date())))
    .returning();
  if (!row) {
    const [known] = await db.select().from(approvals).where(and(eq(approvals.id, approvalId), eq(approvals.userId, userId))).limit(1);
    if (!known) throw notFound("Request");
    throw new AppError("already_decided", known.status === "pending" ? "This request has expired. Continue the task and Mitra will ask again." : "You have already decided on this request.", 409);
  }
  await audit(decision === "approve" ? "approval.approved" : "approval.denied", userId, { tool: row.tool, title: row.title }, request);
  await noteEvent(row.runId, "approval_decided", { title: row.title, decision });
  const [open] = await db.select({ count: count() }).from(approvals).where(and(eq(approvals.runId, row.runId), eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date())));
  if (!open?.count) await db.update(runs).set({ status: "queued", updatedAt: new Date() }).where(and(eq(runs.id, row.runId), eq(runs.userId, userId), inArray(runs.status, ["waiting_approval"])));
  return { approval: approvalView(row), run: await runView(await getRun(userId, row.runId)) };
}
