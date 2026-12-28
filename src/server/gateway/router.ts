import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { ALLOWANCE_EXHAUSTED, type UserSettings } from "@/shared/types";
import { AppError } from "../errors";
import { callModel, type ModelReply, type ModelRequest } from "./call";
import type { CatalogModel } from "./catalog";
import { type Failure, ModelFailure } from "./errors";
import { type Connection, connections } from "./providers";
import { applyFailure, creditUsedThisMonth, type QuotaSnapshot, quotaSnapshot } from "./quota";

/**
 * Chooses which free model answers. It only ever considers providers the user connected and left
 * switched on, and there is no paid option to fall back to.
 */

export interface Candidate {
  ref: string;
  connection: Connection;
  model: CatalogModel;
  /** Tokens that fit into one request, after leaving room for the answer. */
  inputBudget: number;
}

export interface ModelNeeds {
  /** "auto" or "provider/model". */
  preference: string;
  /** Multi-step work prefers stronger models, quick questions prefer faster ones. */
  tier: "fast" | "strong";
  vision: boolean;
  minInput: number;
  /** The model already used by this run. Staying on it keeps the work consistent. */
  current: string | null;
}

interface Unavailable {
  ref: string;
  status: "cooldown" | "exhausted" | "blocked";
  reason: string;
  until: Date | null;
}

export interface Selection {
  ready: Candidate[];
  unavailable: Unavailable[];
  connected: number;
}

/** No model can take the request right now. `until` says when it is worth trying again. */
export class NoModelError extends AppError {
  constructor(code: "no_model" | "allowance_exhausted" | "model_failed", message: string, readonly until: Date | null = null) {
    super(code, message, 503);
  }
}

const refOf = (connection: Connection, model: CatalogModel) => `${connection.provider.id}/${model.id}`;

function inputBudget(connection: Connection, model: CatalogModel): number {
  const perMinute = model.limits.tpm === null ? Number.POSITIVE_INFINITY : model.limits.tpm * 0.85;
  return Math.floor(Math.min(connection.provider.maxInput, model.context - model.maxOutput, perMinute - model.maxOutput));
}

export async function restrictionOf(userId: string, connection: Connection, model: CatalogModel, quota: QuotaSnapshot): Promise<Omit<Unavailable, "ref"> | null> {
  const restriction = quota.restriction(connection.provider.id, model.id);
  if (restriction && restriction.status !== "ok") return { status: restriction.status, reason: restriction.reason, until: restriction.until };
  const budget = connection.meta.budgetUsd;
  if (budget !== undefined && (await creditUsedThisMonth(userId, connection.provider.id)) >= budget) {
    const now = new Date();
    return { status: "exhausted", reason: "The monthly limit you chose for the included credit is reached.", until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) };
  }
  return null;
}

export async function selectModels(userId: string, settings: UserSettings, needs: ModelNeeds): Promise<Selection> {
  const [connected, quota] = await Promise.all([connections(userId), quotaSnapshot(userId)]);
  const active = connected.filter((connection) => connection.enabled);
  const all = active.flatMap((connection) =>
    [...connection.models]
      .sort((a, b) => Number(b.tier === needs.tier) - Number(a.tier === needs.tier))
      .map((model): Candidate => ({ ref: refOf(connection, model), connection, model, inputBudget: inputBudget(connection, model) })),
  );
  const wanted = [needs.current, needs.preference].filter((ref) => ref && ref !== "auto");
  const ordered = [...wanted.flatMap((ref) => all.filter((entry) => entry.ref === ref)), ...all.filter((entry) => !wanted.includes(entry.ref))];
  // With automatic switching off, only the chosen model (or the one already in use) may answer.
  const allowed = settings.autoSwitchModels || !wanted.length ? ordered : ordered.filter((entry) => wanted.includes(entry.ref));

  const suitable = allowed.filter((entry) => (!needs.vision || entry.model.vision) && entry.inputBudget >= needs.minInput);
  if (all.length && !suitable.length) {
    throw new NoModelError("no_model", needs.vision ? "None of your models can look at images. Connect Google Gemini, or remove the image." : "Your connected models are too small for this kind of task. Connect Google Gemini, Cloudflare or OpenRouter in Settings.");
  }
  const checked = await Promise.all(suitable.map(async (entry) => ({ entry, restriction: await restrictionOf(userId, entry.connection, entry.model, quota) })));
  return {
    ready: checked.filter((item) => !item.restriction).map((item) => item.entry),
    unavailable: checked.flatMap((item) => (item.restriction ? [{ ref: item.entry.ref, ...item.restriction }] : [])),
    connected: active.length,
  };
}

export interface GenerateOptions {
  userId: string;
  runId: string | null;
  settings: UserSettings;
  needs: ModelNeeds;
  signal: AbortSignal;
  /** Builds the request for a specific model, because context sizes differ. */
  build(candidate: Candidate): ModelRequest;
  onText(delta: string): void;
  /** The text streamed so far belongs to a failed attempt and must be discarded. */
  onRestart(): void;
  onEvent(type: "model_error" | "model_switched", data: Record<string, unknown>): Promise<void>;
}

const MAX_WAIT_MS = 30_000;
const RETRIES: Partial<Record<Failure["kind"], number>> = { rate_limited: 2, overloaded: 2, network: 2 };

export async function generate(options: GenerateOptions): Promise<ModelReply & { candidate: Candidate }> {
  const selection = await selectModels(options.userId, options.settings, options.needs);
  if (!selection.connected) throw new NoModelError("no_model", "No AI model is connected yet. Open Settings, Models, and connect a free one.");
  let last: Failure | null = null;
  let previous: Candidate | null = null;

  for (const candidate of selection.ready) {
    if (previous) await options.onEvent("model_switched", { from: previous.ref, to: candidate.ref, reason: last?.message ?? "" });
    const request = options.build(candidate);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const reply = await callModel(candidate.connection, candidate.model, request, options);
        return { ...reply, candidate };
      } catch (error) {
        if (!(error instanceof ModelFailure)) throw error;
        const { failure } = error;
        last = failure;
        options.onRestart();
        if (failure.kind === "refused" || failure.kind === "guard") throw error;
        // Some free endpoints cannot be forced to call one particular tool. Asking politely works too.
        if (failure.kind === "bad_request" && typeof request.toolChoice === "object") {
          request.toolChoice = "auto";
          continue;
        }
        const wait = failure.kind === "rate_limited" ? (failure.retryAfterMs ?? 8_000) + 500 : 1_000 * 3 ** attempt;
        const retry = attempt < (RETRIES[failure.kind] ?? 0) && wait <= MAX_WAIT_MS;
        await options.onEvent("model_error", { model: candidate.ref, kind: failure.kind, message: failure.message, retryInMs: retry ? wait : null });
        if (!retry) break;
        await sleep(wait, undefined, { signal: options.signal });
      }
    }
    await applyFailure(options.userId, candidate.connection.provider.id, candidate.model.id, last);
    previous = candidate;
  }
  throw await unavailableError(options, last);
}

async function unavailableError(options: GenerateOptions, last: Failure | null): Promise<NoModelError> {
  const { unavailable } = await selectModels(options.userId, options.settings, options.needs);
  const temporary = unavailable.filter((entry) => entry.status !== "blocked");
  const next = Math.min(...temporary.map((entry) => entry.until?.getTime() ?? Number.POSITIVE_INFINITY));
  const until = Number.isFinite(next) ? new Date(next) : null;
  if (last?.kind === "rate_limited" || temporary.some((entry) => entry.status === "exhausted")) return new NoModelError("allowance_exhausted", ALLOWANCE_EXHAUSTED, until);
  // A busy or unreachable model is not a used-up allowance, so the user hears what really happened.
  const reason = last?.message ?? (temporary[0] ?? unavailable[0])?.reason;
  return new NoModelError("model_failed", reason ?? "No model could answer. Please check Settings, Models.", last?.kind === "network" ? null : until);
}
