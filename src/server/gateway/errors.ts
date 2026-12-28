import "server-only";
import { APICallError } from "ai";
import { AppError, errorMessage } from "../errors";
import { redactSecrets } from "../security/redact";
import type { ProviderId } from "./catalog";

/**
 * Turns the many ways providers say "no" into a small set of situations the router can act on.
 */

export type FailureKind =
  /** Slow down for a moment. */
  | "rate_limited"
  /** The free allowance is used up until it resets. */
  | "quota_exhausted"
  /** The provider wants money. Mitra switches it off. */
  | "billing_required"
  | "auth"
  | "model_unavailable"
  | "overloaded"
  | "context_too_long"
  | "refused"
  | "network"
  | "guard"
  | "bad_request"
  | "unknown";

export interface Failure {
  kind: FailureKind;
  /** Safe to show to the user. */
  message: string;
  /** Whether the whole provider is affected or only this model. */
  scope: "provider" | "model";
  retryAfterMs?: number;
  until?: Date;
}

export class ModelFailure extends AppError {
  constructor(readonly failure: Failure) {
    super(failure.kind, failure.message, 502);
  }
}

const seconds = (value: string | undefined | null): number | undefined => {
  if (!value) return undefined;
  const number = Number(value);
  if (Number.isFinite(number)) return number * 1000;
  // Durations such as "2m59.56s", "7.66s" or "120ms".
  const match = /^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?(?:(\d+)ms)?$/.exec(value.trim());
  if (!match || !match[0]) return undefined;
  return (Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)) * 1000 + Number(match[4] ?? 0);
};

export function classify(provider: ProviderId, error: unknown): Failure {
  if (error instanceof ModelFailure) return error.failure;
  if (error instanceof AppError && error.code === "free_only") return { kind: "guard", message: error.message, scope: "model" };
  const api = findApiError(error);
  if (!api || api.statusCode === undefined) return classifyTransport(provider, error);

  const body = api.responseBody ?? "";
  const text = `${api.message} ${body}`;
  const header = (name: string) => api.responseHeaders?.[name];
  const retryAfterMs = seconds(header("retry-after"));
  const special = SPECIAL[provider]?.({ status: api.statusCode, text, body, header, retryAfterMs });
  if (special) return special;

  switch (api.statusCode) {
    case 401:
      return { kind: "auth", message: "The key was not accepted. Please check it in Settings.", scope: "provider" };
    case 402:
      return billing();
    case 403:
      return { kind: "auth", message: "The key does not have access to this model.", scope: "model" };
    case 404:
    case 410:
      return { kind: "model_unavailable", message: "This model is not offered any more.", scope: "model" };
    case 413:
      return tooLong();
    case 429:
      return { kind: "rate_limited", message: "Too many requests in a short time.", scope: "model", retryAfterMs };
    case 400:
    case 422:
      if (/context (length|window)|too many tokens|maximum context|token limit|too long|exceeds? the (max|limit)/i.test(text)) return tooLong();
      return { kind: "bad_request", message: `The model did not accept the request: ${shorten(api.message)}`, scope: "model" };
    default:
      if (api.statusCode >= 500 || api.statusCode === 408 || api.statusCode === 409) {
        return { kind: "overloaded", message: "The model is busy right now.", scope: "model", retryAfterMs };
      }
      return { kind: "unknown", message: shorten(api.message), scope: "model" };
  }
}

const billing = (): Failure => ({
  kind: "billing_required",
  message: "This provider asked for payment, so Mitra switched it off. Nothing was charged.",
  scope: "provider",
});

const tooLong = (): Failure => ({ kind: "context_too_long", message: "The request is too long for this model.", scope: "model" });

interface Signal {
  status: number;
  text: string;
  body: string;
  header: (name: string) => string | undefined;
  retryAfterMs: number | undefined;
}

const SPECIAL: Partial<Record<ProviderId, (signal: Signal) => Failure | null>> = {
  gemini({ status, text, body }) {
    // Any sign of a paid tier means billing is active on the project, so the free promise no longer holds.
    if (status === 402 || /paid_?tier|spend cap|prepay/i.test(text)) return billing();
    if (/FREE_TIER_VERIFICATION_REQUIRED/.test(text)) return { kind: "auth", message: "Google wants to verify your project first. Open AI Studio, Projects, and follow “Verification needed”.", scope: "provider" };
    if (/API key (not valid|expired)|API_KEY_INVALID/i.test(text)) return { kind: "auth", message: "The key was not accepted. Please check it in Settings.", scope: "provider" };
    if (status === 400 && /FAILED_PRECONDITION/.test(text)) return { kind: "auth", message: "Google does not offer the free tier in your country.", scope: "provider" };
    if (status !== 429) return null;
    // A limit of 0 means the model has no free allowance at all.
    if (/limit:\s*0\b/.test(text)) return { kind: "billing_required", message: "This model has no free allowance on your account, so Mitra will not use it.", scope: "model" };
    if (/PerDay/i.test(body)) return { kind: "quota_exhausted", message: "Today's free Gemini allowance for this model is used up.", scope: "model" };
    return { kind: "rate_limited", message: "Too many requests in a short time.", scope: "model", retryAfterMs: seconds(/"retryDelay":\s*"([^"]+)"/.exec(body)?.[1]) };
  },
  cloudflare({ status, text }) {
    if (status === 402 || /\b(2021|2049|2052)\b/.test(text)) return billing();
    // Cloudflare counts over a rolling 24 hours, so the allowance comes back bit by bit instead of at midnight.
    if (/\b(3036|4006)\b|daily free allocation/i.test(text)) return { kind: "quota_exhausted", message: "The 10,000 free Neurons for the last 24 hours are used up.", scope: "provider", until: new Date(Date.now() + 3_600_000) };
    if (/\b3040\b/.test(text)) return { kind: "overloaded", message: "The model is busy right now.", scope: "model" };
    if (/\b5035\b|Workers Paid/i.test(text)) return { kind: "billing_required", message: "This model needs a paid Cloudflare plan, so Mitra will not use it.", scope: "model" };
    if (status === 410 || /\b5028\b/.test(text)) return { kind: "model_unavailable", message: "This model is not offered any more.", scope: "model" };
    return null;
  },
  openrouter({ status, text, body, header, retryAfterMs }) {
    if (status !== 429) return status === 404 ? { kind: "model_unavailable", message: "No free provider is offering this model right now.", scope: "model" } : null;
    const reset = Number(header("x-ratelimit-reset") ?? /X-RateLimit-Reset"?:\s*"?(\d{10,})/i.exec(body)?.[1]);
    const until = Number.isFinite(reset) && reset > 0 ? new Date(reset > 1e12 ? reset : reset * 1000) : undefined;
    if (/free_tier_daily|free-models-per-day/i.test(text)) return { kind: "quota_exhausted", message: "Today's free OpenRouter requests are used up.", scope: "provider", until };
    if (/free_tier_per_minute|free-models-per-min/i.test(text)) {
      return { kind: "rate_limited", message: "Too many requests in a short time.", scope: "provider", retryAfterMs: until ? Math.max(1_000, until.getTime() - Date.now()) : 60_000 };
    }
    return { kind: "overloaded", message: "This free model is busy right now.", scope: "model", retryAfterMs };
  },
  groq({ status, text, header, retryAfterMs }) {
    if (status === 413) return tooLong();
    if (status !== 429) return null;
    const daily = /per day|\bRPD\b|\bTPD\b/i.test(text) || header("x-ratelimit-remaining-requests") === "0" || (retryAfterMs ?? 0) > 300_000;
    if (!daily) return { kind: "rate_limited", message: "Too many requests in a short time.", scope: "model", retryAfterMs };
    const wait = seconds(header("x-ratelimit-reset-requests")) ?? retryAfterMs;
    return { kind: "quota_exhausted", message: "Today's free Groq allowance for this model is used up.", scope: "model", until: wait ? new Date(Date.now() + wait) : undefined };
  },
  anthropic({ status, text }) {
    if (status === 402 || /credit balance is too low/i.test(text)) {
      return { kind: "billing_required", message: "The included Claude credit is used up. Mitra switched Claude off and will not buy more. Turn it on again after your plan renews.", scope: "provider" };
    }
    if (/reached your specified .*usage limits|enforced_spend_limit_reached/i.test(text)) {
      const now = new Date();
      return { kind: "quota_exhausted", message: "The spending limit you set for Claude has been reached.", scope: "provider", until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) };
    }
    return null;
  },
  ollama({ status, text }) {
    if (status === 404) return { kind: "model_unavailable", message: "This model is not installed. Open a terminal and run: ollama pull <model name>", scope: "model" };
    if (/requires more system memory|out of memory/i.test(text)) return { kind: "model_unavailable", message: "Your computer does not have enough free memory for this model. Try a smaller one.", scope: "model" };
    return null;
  },
};

function classifyTransport(provider: ProviderId, error: unknown): Failure {
  const text = errorMessage(error);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|socket|network|terminated|timed? ?out|EAI_AGAIN/i.test(`${text} ${errorMessage((error as { cause?: unknown })?.cause ?? "")}`)) {
    return { kind: "network", message: provider === "ollama" ? "Ollama is not running on this computer. Start Ollama and try again." : "The provider could not be reached.", scope: "provider" };
  }
  return { kind: "unknown", message: shorten(text), scope: "model" };
}

function findApiError(error: unknown): APICallError | null {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (APICallError.isInstance(current)) return current;
    current = (current as Error & { lastError?: unknown }).lastError ?? current.cause;
  }
  return null;
}

const shorten = (text: string) => redactSecrets(text).replace(/\s+/g, " ").slice(0, 240);
