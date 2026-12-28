import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { approvals } from "../db/schema";
import { AppError, errorMessage } from "../errors";
import { newId } from "../ids";
import { log } from "../log";
import { redactSecrets } from "../security/redact";
import { truncate } from "../text/terms";
import type { ToolContext, ToolDefinition, ToolResult } from "../tools/types";
import { asData } from "../tools/untrusted";
import { actionHash, type RunSession } from "./session";
import { approvalView, type ToolCallRow } from "./views";

/** Runs one tool call: validation, approval, time limit, retries and bookkeeping. */

const APPROVAL_LIFETIME_MS = 24 * 3_600_000;
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_OUTPUT_CHARS = 60_000;
const RETRY_DELAYS_MS = [1_000, 4_000];
const TEMPORARY = new Set(["timeout", "unreachable", "rate_limited", "busy"]);

export type ToolOutcome = "finished" | "waiting";

/** Small models like to create the finished file once more in the last step. The user should get it only once. */
function earlierTwin(session: RunSession, tool: ToolDefinition, call: ToolCallRow): ToolCallRow | undefined {
  if (tool.repeatable || tool.risk !== "write" || (tool.group !== "files" && tool.group !== "data")) return undefined;
  // After a deletion the same file may really be wanted again.
  if (session.calls.some((other) => other.name === "delete_file" && other.status === "done")) return undefined;
  return session.calls.find((other) => other.id !== call.id && other.status === "done" && other.inputHash === call.inputHash);
}

export async function runToolCall(session: RunSession, tool: ToolDefinition | undefined, call: ToolCallRow, context: ToolContext): Promise<ToolOutcome> {
  if (!tool) {
    await session.updateCall(call.id, { status: "error", output: `There is no tool called "${call.name}". Use one of the tools you were given.`, summary: "Unknown tool", finishedAt: new Date() });
    return "finished";
  }
  const input = parseInput(tool, call.input);
  if (!input.success) {
    await session.updateCall(call.id, { status: "error", output: `The input is not valid. Fix it and call the tool again.\n${z.prettifyError(input.error)}`, summary: "Input was corrected", finishedAt: new Date() });
    return "finished";
  }
  const twin = earlierTwin(session, tool, call);
  if (twin) {
    await session.updateCall(call.id, { status: "done", output: `Nothing was done again, because this exact call already succeeded in this task. Its result was: ${twin.output}`, summary: twin.summary, finishedAt: new Date() });
    return "finished";
  }

  let permission: Permission;
  try {
    permission = await checkPermission(session, tool, call, input.data, context);
  } catch (error) {
    // For example a file that does not exist. The model is told, and nothing is done.
    await recordFailure(session, tool, call, error, 0, 0);
    return "finished";
  }
  if (permission === "waiting") return "waiting";
  if (permission === "denied") return "finished";

  await session.updateCall(call.id, { status: "running", attempts: call.attempts + 1 });
  await session.event("tool_started", { tool: tool.name });
  const started = Date.now();
  // An interrupted lookup can simply run again. Something that changes data is allowed to finish.
  const signal = tool.repeatable ? context.signal : new AbortController().signal;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await withTimeLimit(tool, signal, (limited) => tool.run(input.data, { ...context, signal: limited }));
      await saveResult(session, tool, call, result, attempt, Date.now() - started);
      return "finished";
    } catch (error) {
      if (tool.repeatable && context.signal.aborted) {
        await session.updateCall(call.id, { status: "pending" });
        throw context.signal.reason;
      }
      const code = error instanceof AppError ? error.code : "failed";
      const delay = RETRY_DELAYS_MS[attempt];
      if (tool.repeatable && TEMPORARY.has(code) && delay !== undefined) {
        await session.event("tool_retried", { tool: tool.name, reason: errorMessage(error), attempt: attempt + 2 });
        await sleep(delay);
        continue;
      }
      await recordFailure(session, tool, call, error, attempt + 1, Date.now() - started);
      return "finished";
    }
  }
}

async function recordFailure(session: RunSession, tool: ToolDefinition, call: ToolCallRow, error: unknown, attempts: number, durationMs: number): Promise<void> {
  if (!(error instanceof AppError)) log.error("Tool failed", error, { tool: tool.name });
  const message = redactSecrets(error instanceof AppError ? error.message : "This tool failed unexpectedly.");
  await session.updateCall(call.id, { status: "error", output: message, summary: truncate(message, 140), attempts: call.attempts + attempts, durationMs, finishedAt: new Date() });
  await session.event("tool_failed", { tool: tool.name, reason: message });
}

async function saveResult(session: RunSession, tool: ToolDefinition, call: ToolCallRow, result: ToolResult, attempt: number, durationMs: number): Promise<void> {
  const text = truncate(result.text, MAX_OUTPUT_CHARS);
  await session.saveSources();
  await session.updateCall(call.id, {
    status: "done",
    output: tool.untrusted ? asData(tool.title, text) : redactSecrets(text),
    summary: truncate(result.summary, 200),
    urls: (result.urls ?? []).slice(0, 300),
    attempts: call.attempts + attempt + 1,
    durationMs,
    finishedAt: new Date(),
  });
  await session.event("tool_finished", { tool: tool.name, summary: truncate(result.summary, 200) });
}

async function withTimeLimit<T>(tool: ToolDefinition, signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = AbortSignal.timeout(tool.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const combined = AbortSignal.any([signal, limit]);
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => reject(limit.aborted ? new AppError("timeout", `${tool.title} took too long.`, 504) : signal.reason);
    if (combined.aborted) stop();
    else combined.addEventListener("abort", stop, { once: true });
  });
  return Promise.race([run(combined), stopped]);
}

/* ----------------------------------------------------------- approvals */

type Permission = "allowed" | "waiting" | "denied";

async function checkPermission(session: RunSession, tool: ToolDefinition, call: ToolCallRow, input: unknown, context: ToolContext): Promise<Permission> {
  const db = await getDb();
  const [existing] = await db.select().from(approvals).where(eq(approvals.toolCallId, call.id)).limit(1);
  if (existing) {
    if (existing.status === "approved") {
      // Marked as used in the same statement that checks it, so one approval can never run twice.
      const used = await db
        .update(approvals)
        .set({ status: "used" })
        .where(and(eq(approvals.id, existing.id), eq(approvals.status, "approved"), eq(approvals.inputHash, actionHash(tool.name, call.input)), gt(approvals.expiresAt, new Date())))
        .returning({ id: approvals.id });
      if (used.length) return "allowed";
    }
    if (existing.status === "pending" && existing.expiresAt.getTime() > Date.now()) return "waiting";
    const output = existing.status === "denied" ? "The user declined this action. Do not try it again. Continue without it or explain what is missing." : "The approval for this action ran out. It was not done.";
    await session.updateCall(call.id, { status: "denied", output, summary: "Not approved", finishedAt: new Date() });
    return "denied";
  }

  const request = tool.approval ? await tool.approval(input, context) : null;
  if (!request) {
    if (tool.risk !== "consequential") return "allowed";
    throw new Error(`${tool.name} is consequential but did not describe what it wants to do`);
  }
  const [row] = await db
    .insert(approvals)
    .values({ id: newId("appr"), userId: session.run.userId, runId: session.run.id, toolCallId: call.id, tool: tool.name, inputHash: actionHash(tool.name, call.input), expiresAt: new Date(Date.now() + APPROVAL_LIFETIME_MS), ...request })
    .returning();
  await session.updateCall(call.id, { status: "awaiting_approval" });
  session.send({ type: "approval", approval: approvalView(row!) });
  await session.event("approval_requested", { title: request.title });
  return "waiting";
}

/* --------------------------------------------------------------- input */

/** Validates tool input. Small models often send numbers or lists as text, which is repaired once. */
export function parseInput(tool: Pick<ToolDefinition, "input">, raw: unknown) {
  const first = tool.input.safeParse(raw);
  if (first.success) return first;
  const copy: unknown = structuredClone(raw);
  let repaired = false;
  for (const issue of first.error.issues) {
    if (issue.code !== "invalid_type" || !issue.path.length) continue;
    const parent = issue.path.slice(0, -1).reduce<unknown>((node, key) => (node as Record<PropertyKey, unknown> | undefined)?.[key], copy) as Record<PropertyKey, unknown> | undefined;
    const key = issue.path.at(-1)!;
    const value = parent?.[key];
    const fixed = convert(value, issue.expected);
    if (parent && fixed !== undefined) {
      parent[key] = fixed;
      repaired = true;
    }
  }
  if (!repaired) return first;
  const second = tool.input.safeParse(copy);
  return second.success ? second : first;
}

function convert(value: unknown, expected: string): unknown {
  if (value === null) return undefined;
  if (expected === "string" && (typeof value === "number" || typeof value === "boolean")) return String(value);
  if (expected === "array" && typeof value !== "string") return [value];
  if (typeof value !== "string") return undefined;
  if ((expected === "number" || expected === "int") && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  if (expected === "boolean" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  if (expected === "array" || expected === "object" || expected === "record") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed) === (expected === "array") && parsed !== null && typeof parsed === "object") return parsed;
    } catch {
      // Not JSON; a single value may still be meant as a list with one entry.
    }
    return expected === "array" && value.trim() ? [value] : undefined;
  }
  return undefined;
}
