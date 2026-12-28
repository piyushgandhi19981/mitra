import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import type { AssistantModelMessage } from "ai";
import type { RunEventType, Source, StreamEvent } from "@/shared/types";
import { getDb } from "../db/client";
import { runEvents, runMessages, runs, runSteps, toolCalls } from "../db/schema";
import { newId } from "../ids";
import { sha256 } from "../security/crypto";
import { redactObject } from "../security/redact";
import type { NewSource } from "../tools/types";
import type { ModelReply } from "../gateway/call";
import { type Plan, STEP_TOOL } from "./plan";
import { eventView, runSummary, runView, stepView, toolCallView, type RunRow, type StepRow, type ToolCallRow } from "./views";

/**
 * The state of one run while it is being worked on. Every change is written to the database first and
 * then announced, so whatever the user sees survives a crash, a restart or a closed browser.
 */

export type TranscriptEntry =
  | { kind: "assistant"; message: AssistantModelMessage }
  /** A message from Mitra's own engine to the model, such as "two steps are still open". */
  | { kind: "note"; text: string };

type RunPatch = Partial<typeof runs.$inferInsert>;

/** After this many turns in a row without progress, a model is going round in circles. */
const NO_PROGRESS = { sameCalls: 4, onlyErrors: 6 };

/** Same input, same text, whatever order the keys came in. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Identifies exactly what a tool is about to do. An approval is only valid for this value. */
export const actionHash = (tool: string, input: unknown): string => sha256(`${tool}\n${canonicalJson(input)}`);

export class RunSession {
  steps: StepRow[] = [];
  calls: ToolCallRow[] = [];
  transcript: TranscriptEntry[] = [];
  sources: Source[];
  private draftSavedAt = 0;

  private constructor(public run: RunRow, private readonly emit: (event: StreamEvent) => void) {
    this.sources = [...run.sources];
  }

  static async open(runId: string, emit: (event: StreamEvent) => void): Promise<RunSession> {
    const db = await getDb();
    const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
    const session = new RunSession(run!, emit);
    const [steps, calls, transcript] = await Promise.all([
      db.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(asc(runSteps.position)),
      db.select().from(toolCalls).where(eq(toolCalls.runId, runId)).orderBy(asc(toolCalls.createdAt)),
      db.select().from(runMessages).where(eq(runMessages.runId, runId)).orderBy(asc(runMessages.position)),
    ]);
    session.steps = steps;
    session.calls = calls;
    session.transcript = transcript.map((row) => row.message as TranscriptEntry);
    return session;
  }

  send(event: StreamEvent): void {
    this.emit(event);
  }

  async snapshot(): Promise<void> {
    this.emit({ type: "snapshot", run: await runView(this.run) });
  }

  async update(patch: RunPatch): Promise<void> {
    const db = await getDb();
    const [row] = await db.update(runs).set({ ...patch, updatedAt: new Date() }).where(eq(runs.id, this.run.id)).returning();
    this.run = row!;
    this.emit({ type: "run", run: runSummary(this.run) });
  }

  async event(type: RunEventType, data: Record<string, unknown> = {}): Promise<void> {
    const db = await getDb();
    const [row] = await db.insert(runEvents).values({ runId: this.run.id, type, data: redactObject(data) as Record<string, unknown> }).returning();
    this.emit({ type: "event", event: eventView(row!) });
  }

  /* ------------------------------------------------------------- plan */

  get activeStep(): StepRow | undefined {
    return this.steps.find((step) => step.status === "active");
  }

  get openSteps(): StepRow[] {
    return this.steps.filter((step) => step.status === "active" || step.status === "pending");
  }

  async startPlan(plan: Plan): Promise<void> {
    const db = await getDb();
    const rows = plan.steps.map((step, position) => ({ id: newId("step"), runId: this.run.id, position, title: step.title, detail: step.detail, status: position === 0 ? ("active" as const) : ("pending" as const), startedAt: position === 0 ? new Date() : null }));
    this.steps = await db.transaction(async (tx) => {
      await tx.delete(runSteps).where(eq(runSteps.runId, this.run.id));
      return tx.insert(runSteps).values(rows).returning();
    });
    const understanding = { objective: plan.objective, assumptions: plan.assumptions, deliverables: plan.deliverables };
    await this.update({ mode: "task", understanding, toolGroups: plan.tool_groups });
    this.announceSteps();
    await this.event("understood", { objective: plan.objective });
    await this.event("planned", { steps: rows.map((row) => row.title) });
  }

  async finishStep(outcome: "done" | "skipped" | "failed", findings: string): Promise<StepRow | undefined> {
    const current = this.activeStep;
    if (!current) return undefined;
    await this.patchStep(current.id, { status: outcome, findings, finishedAt: new Date() });
    await this.event("step_finished", { step: current.title, outcome });
    const next = this.steps.find((step) => step.status === "pending");
    if (next) {
      await this.patchStep(next.id, { status: "active", startedAt: new Date() });
      await this.event("step_started", { step: next.title });
    }
    this.announceSteps();
    return next;
  }

  private async patchStep(id: string, patch: Partial<typeof runSteps.$inferInsert>): Promise<void> {
    const db = await getDb();
    const [row] = await db.update(runSteps).set(patch).where(eq(runSteps.id, id)).returning();
    this.steps = this.steps.map((step) => (step.id === id ? row! : step));
  }

  private announceSteps(): void {
    this.emit({ type: "steps", steps: this.steps.map(stepView) });
  }

  /* ------------------------------------------------------- transcript */

  async addNote(text: string): Promise<void> {
    await this.append([{ kind: "note", text }]);
  }

  /** Stores the model's turn and the tool calls it asked for in one transaction, before any of them runs. */
  async addTurn(reply: ModelReply): Promise<void> {
    // Providers number their calls differently, or not at all, so Mitra gives every call its own id.
    const ids = new Map(reply.toolCalls.map((call) => [call.callId, newId("call")]));
    const content = Array.isArray(reply.message.content) ? reply.message.content : [{ type: "text" as const, text: reply.message.content }];
    const message: AssistantModelMessage = {
      role: "assistant",
      content: content.map((part) => (part.type === "tool-call" ? { ...part, toolCallId: ids.get(part.toolCallId) ?? part.toolCallId, input: asObject(part.input) } : part)),
    };
    const stepId = this.activeStep?.id ?? null;
    const now = Date.now();
    const rows = reply.toolCalls.map((call, index) => {
      const input = asObject(call.input);
      return {
        id: newId("tool"), runId: this.run.id, userId: this.run.userId, stepId, callId: ids.get(call.callId)!, name: call.name, input,
        inputHash: actionHash(call.name, input),
        status: call.problem ? ("error" as const) : ("pending" as const),
        output: call.problem ? `${call.problem}${reply.truncated ? " It was cut off because it was too long: split the work into smaller calls." : ""}` : "",
        // Keeps the order of calls made in the same turn.
        createdAt: new Date(now + index),
      };
    });
    const created = await this.append([{ kind: "assistant", message }], rows);
    this.calls.push(...created);
    for (const call of created) this.emit({ type: "tool", tool: toolCallView(call) });
  }

  /** True when more turns would only use up the free allowance: the model repeats itself or gets nothing but errors. */
  get stuck(): boolean {
    const turns = this.transcript.flatMap((entry) => {
      if (entry.kind !== "assistant" || typeof entry.message.content === "string") return [];
      const ids = new Set(entry.message.content.map((part) => (part.type === "tool-call" ? part.toolCallId : "")));
      const calls = this.calls.filter((call) => ids.has(call.callId));
      return calls.length ? [{ failed: calls.every((call) => call.status === "error"), repeatable: calls.every((call) => call.name !== STEP_TOOL), action: calls.map((call) => call.inputHash).join() }] : [];
    });
    const last = (count: number) => (turns.length >= count ? turns.slice(-count) : null);
    const same = last(NO_PROGRESS.sameCalls);
    return Boolean(last(NO_PROGRESS.onlyErrors)?.every((turn) => turn.failed) || same?.every((turn) => turn.repeatable && turn.action === same[0]!.action));
  }

  private async append(entries: TranscriptEntry[], calls: Array<typeof toolCalls.$inferInsert> = []): Promise<ToolCallRow[]> {
    const db = await getDb();
    const start = this.transcript.length;
    const created = await db.transaction(async (tx) => {
      await tx.insert(runMessages).values(entries.map((message, index) => ({ runId: this.run.id, position: start + index, message })));
      if (!calls.length) return [];
      const rows = await tx.insert(toolCalls).values(calls).returning();
      await tx.update(runs).set({ toolCallCount: sql`${runs.toolCallCount} + ${calls.length}` }).where(eq(runs.id, this.run.id));
      return rows;
    });
    this.run = { ...this.run, toolCallCount: this.run.toolCallCount + calls.length };
    this.transcript.push(...entries);
    return created;
  }

  async updateCall(id: string, patch: Partial<typeof toolCalls.$inferInsert>): Promise<ToolCallRow> {
    const db = await getDb();
    const [row] = await db.update(toolCalls).set(patch).where(and(eq(toolCalls.id, id), eq(toolCalls.runId, this.run.id))).returning();
    this.calls = this.calls.map((call) => (call.id === id ? row! : call));
    this.emit({ type: "tool", tool: toolCallView(row!) });
    return row!;
  }

  /* ----------------------------------------------- draft and sources */

  /** Shows the answer while it is written. It is saved about once a second for anyone who joins later. */
  showDraft(text: string, delta?: string): void {
    this.run = { ...this.run, draft: text };
    this.emit(delta === undefined ? { type: "draft", text } : { type: "delta", text: delta });
    if (Date.now() - this.draftSavedAt < 1_000 && text) return;
    this.draftSavedAt = Date.now();
    void getDb()
      .then((db) => db.update(runs).set({ draft: text }).where(eq(runs.id, this.run.id)))
      .catch(() => undefined);
  }

  addSource(source: NewSource): number {
    const same = this.sources.find((entry) => (source.url ? entry.url === source.url : entry.fileId === source.fileId && entry.location === source.location));
    if (same) return same.id;
    const id = this.sources.length + 1;
    this.sources.push({ ...source, id, retrievedAt: new Date().toISOString() });
    return id;
  }

  async saveSources(): Promise<void> {
    if (this.sources.length === this.run.sources.length) return;
    await this.update({ sources: this.sources });
    this.emit({ type: "sources", sources: this.sources });
  }
}

/** Models sometimes send broken input. It is kept for the record in a form that can always be replayed. */
function asObject(input: unknown): Record<string, unknown> {
  if (input !== null && typeof input === "object" && !Array.isArray(input)) return input as Record<string, unknown>;
  return input === undefined || input === "" ? {} : { value: input };
}
