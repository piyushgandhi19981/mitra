import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { modelCalls, providerState } from "../db/schema";
import { newId } from "../ids";
import { type CatalogModel, providerById, type ProviderId } from "./catalog";
import { nextReset, startOfDay } from "./clock";
import type { Failure } from "./errors";

/**
 * The central quota manager. It counts every call, remembers which allowances are used up and until
 * when, and stores remaining allowances only when a provider reports them itself.
 */

export type StateRow = typeof providerState.$inferSelect;

/** Exactly what the provider said, with the time it said it. */
export interface ReportedAllowance {
  remainingRequests?: number;
  limitRequests?: number;
  observedAt: string;
}

export interface Usage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

const key = (provider: string, model: string) => `${provider}/${model}`;

export class QuotaSnapshot {
  constructor(
    private readonly states: Map<string, StateRow>,
    private readonly usage: Map<string, Usage>,
    private readonly now = Date.now(),
  ) {}

  /** The restriction currently in force for a model, if any. Expired ones count as lifted. */
  restriction(provider: ProviderId, model: string): StateRow | null {
    for (const row of [this.states.get(key(provider, "*")), this.states.get(key(provider, model))]) {
      if (row && row.status !== "ok" && (row.until === null || row.until.getTime() > this.now)) return row;
    }
    return null;
  }

  usedToday(provider: ProviderId, model: string): Usage {
    return this.usage.get(key(provider, model)) ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
  }

  reported(provider: ProviderId, model: string): ReportedAllowance | null {
    const row = this.states.get(key(provider, model)) ?? this.states.get(key(provider, "*"));
    const reported = row?.reported as Partial<ReportedAllowance> | undefined;
    if (!reported?.observedAt) return null;
    // A number from before the last reset says nothing about today.
    const zone = providerById(provider)?.resetZone ?? "UTC";
    return Date.parse(reported.observedAt) >= startOfDay(zone).getTime() ? (reported as ReportedAllowance) : null;
  }
}

export async function quotaSnapshot(userId: string): Promise<QuotaSnapshot> {
  const db = await getDb();
  const since = new Date(Date.now() - 86_400_000);
  const [states, calls] = await Promise.all([
    db.select().from(providerState).where(eq(providerState.userId, userId)),
    db
      .select({ provider: modelCalls.provider, model: modelCalls.model, inputTokens: modelCalls.inputTokens, outputTokens: modelCalls.outputTokens, createdAt: modelCalls.createdAt })
      .from(modelCalls)
      .where(and(eq(modelCalls.userId, userId), gte(modelCalls.createdAt, since))),
  ]);
  const usage = new Map<string, Usage>();
  for (const call of calls) {
    if (call.createdAt < startOfDay(providerById(call.provider)?.resetZone ?? "UTC")) continue;
    const entry = usage.get(key(call.provider, call.model)) ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
    entry.requests += 1;
    entry.inputTokens += call.inputTokens;
    entry.outputTokens += call.outputTokens;
    usage.set(key(call.provider, call.model), entry);
  }
  return new QuotaSnapshot(new Map(states.map((row) => [key(row.provider, row.model), row])), usage);
}

async function saveState(userId: string, provider: ProviderId, model: string, values: Partial<Pick<StateRow, "status" | "reason" | "until" | "reported">>): Promise<void> {
  const db = await getDb();
  await db
    .insert(providerState)
    .values({ userId, provider, model, status: "ok", ...values })
    .onConflictDoUpdate({ target: [providerState.userId, providerState.provider, providerState.model], set: { ...values, updatedAt: new Date() } });
}

/** Applies a provider's refusal: the model or the whole provider is left alone until its allowance returns. */
export async function applyFailure(userId: string, provider: ProviderId, model: string, failure: Failure): Promise<void> {
  const target = failure.scope === "provider" ? "*" : model;
  const zone = providerById(provider)?.resetZone ?? "UTC";
  switch (failure.kind) {
    case "quota_exhausted":
      return saveState(userId, provider, target, { status: "exhausted", reason: failure.message, until: failure.until ?? nextReset(zone) });
    case "billing_required":
    case "auth":
      // No automatic way back: the user has to look at it and switch the provider on again.
      return saveState(userId, provider, target, { status: "blocked", reason: failure.message, until: null });
    case "model_unavailable":
      // Local models can be installed at any moment; hosted ones rarely come back the same day.
      return saveState(userId, provider, target, { status: "blocked", reason: failure.message, until: new Date(Date.now() + (provider === "ollama" ? 30_000 : 6 * 3_600_000)) });
    case "rate_limited":
      return saveState(userId, provider, target, { status: "cooldown", reason: failure.message, until: new Date(Date.now() + Math.min(failure.retryAfterMs ?? 30_000, 3_600_000)) });
    case "overloaded":
    case "network":
      return saveState(userId, provider, target, { status: "cooldown", reason: failure.message, until: new Date(Date.now() + 20_000) });
    default:
      return;
  }
}

export async function blockProvider(userId: string, provider: ProviderId, reason: string): Promise<void> {
  await saveState(userId, provider, "*", { status: "blocked", reason, until: null });
}

export async function saveReported(userId: string, provider: ProviderId, model: string, reported: Omit<ReportedAllowance, "observedAt">): Promise<void> {
  await saveState(userId, provider, model, { reported: { ...reported, observedAt: new Date().toISOString() } });
}

/** Called when the user saves a new key or switches a provider on again. */
export async function clearRestrictions(userId: string, provider: ProviderId): Promise<void> {
  const db = await getDb();
  await db.delete(providerState).where(and(eq(providerState.userId, userId), eq(providerState.provider, provider)));
}

export interface CallRecord {
  userId: string;
  runId: string | null;
  provider: ProviderId;
  model: string;
  status: "ok" | "error" | "aborted";
  errorCode?: string;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
  listCostUsd: number | null;
  durationMs: number;
}

export async function recordCall(call: CallRecord): Promise<void> {
  const db = await getDb();
  await db.insert(modelCalls).values({ id: newId("mcall"), ...call, errorCode: call.errorCode ?? null });
}

export function listCost(model: Pick<CatalogModel, "listPrice">, inputTokens: number, outputTokens: number): number | null {
  return model.listPrice ? (inputTokens * model.listPrice.input + outputTokens * model.listPrice.output) / 1_000_000 : null;
}

/** Included Claude credit used this month, from Mitra's own records. */
export async function creditUsedThisMonth(userId: string, provider: ProviderId): Promise<number> {
  const now = new Date();
  const db = await getDb();
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${modelCalls.listCostUsd}), 0)::float8` })
    .from(modelCalls)
    .where(and(eq(modelCalls.userId, userId), eq(modelCalls.provider, provider), gte(modelCalls.createdAt, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)))));
  return Number(row?.total ?? 0);
}
