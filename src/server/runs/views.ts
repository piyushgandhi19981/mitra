import "server-only";
import { asc, desc, eq, inArray } from "drizzle-orm";
import type { ApprovalView, RunEventType, RunEventView, RunSummary, RunView, StepView, ToolCallView } from "@/shared/types";
import { getDb } from "../db/client";
import { approvals, files, runEvents, runs, runSteps, toolCalls } from "../db/schema";
import { fileView } from "../files/service";
import { toolTitle } from "../tools/titles";

/** Database rows to the shapes the apps use. */

export type RunRow = typeof runs.$inferSelect;
export type StepRow = typeof runSteps.$inferSelect;
export type ToolCallRow = typeof toolCalls.$inferSelect;
export type ApprovalRow = typeof approvals.$inferSelect;

const MAX_EVENTS = 200;
const MAX_OUTPUT_SHOWN = 6_000;

export const runSummary = (row: RunRow): RunSummary => ({
  id: row.id,
  conversationId: row.conversationId,
  userMessageId: row.userMessageId,
  goal: row.goal,
  mode: row.mode,
  status: row.status,
  understanding: row.understanding,
  modelPreference: row.modelPreference,
  provider: row.provider,
  model: row.model,
  error: row.error,
  modelCalls: row.modelCallCount,
  toolCalls: row.toolCallCount,
  inputTokens: row.inputTokens,
  outputTokens: row.outputTokens,
  actualCostUsd: 0,
  listCostUsd: row.listCostUsd > 0 ? row.listCostUsd : null,
  activeMs: row.activeMs,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

export const stepView = (row: StepRow): StepView => ({
  id: row.id,
  title: row.title,
  detail: row.detail,
  status: row.status,
  findings: row.findings,
  startedAt: row.startedAt?.toISOString() ?? null,
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

export const toolCallView = (row: ToolCallRow): ToolCallView => ({
  id: row.id,
  stepId: row.stepId,
  name: row.name,
  title: toolTitle(row.name),
  status: row.status,
  summary: row.summary,
  input: row.input,
  output: row.output.length > MAX_OUTPUT_SHOWN ? `${row.output.slice(0, MAX_OUTPUT_SHOWN)}…` : row.output,
  attempts: row.attempts,
  durationMs: row.durationMs,
  createdAt: row.createdAt.toISOString(),
});

export const approvalView = (row: ApprovalRow): ApprovalView => ({
  id: row.id,
  runId: row.runId,
  toolCallId: row.toolCallId,
  tool: row.tool,
  title: row.title,
  reason: row.reason,
  details: row.details,
  status: row.status === "pending" && row.expiresAt.getTime() < Date.now() ? "expired" : row.status,
  expiresAt: row.expiresAt.toISOString(),
});

export const eventView = (row: typeof runEvents.$inferSelect): RunEventView => ({ id: row.id, type: row.type as RunEventType, data: row.data, at: row.createdAt.toISOString() });

/** Full details of several runs with one query per table. */
export async function runViews(rows: RunRow[]): Promise<RunView[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const db = await getDb();
  const [steps, tools, asked, created, events] = await Promise.all([
    db.select().from(runSteps).where(inArray(runSteps.runId, ids)).orderBy(asc(runSteps.position)),
    db.select().from(toolCalls).where(inArray(toolCalls.runId, ids)).orderBy(asc(toolCalls.createdAt)),
    db.select().from(approvals).where(inArray(approvals.runId, ids)).orderBy(asc(approvals.createdAt)),
    db.select().from(files).where(inArray(files.runId, ids)).orderBy(asc(files.createdAt)),
    Promise.all(ids.map((id) => db.select().from(runEvents).where(eq(runEvents.runId, id)).orderBy(desc(runEvents.id)).limit(MAX_EVENTS))),
  ]);
  return rows.map((row, index) => ({
    ...runSummary(row),
    draft: row.draft,
    sources: row.sources,
    steps: steps.filter((step) => step.runId === row.id).map(stepView),
    tools: tools.filter((call) => call.runId === row.id).map(toolCallView),
    approvals: asked.filter((entry) => entry.runId === row.id).map(approvalView),
    files: created.filter((file) => file.runId === row.id).map(fileView),
    events: events[index]!.reverse().map(eventView),
  }));
}

export const runView = async (row: RunRow): Promise<RunView> => (await runViews([row]))[0]!;
