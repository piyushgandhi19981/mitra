import { APICallError } from "ai";
import { describe, expect, it } from "vitest";
import type { ProviderId } from "@/server/gateway/catalog";
import { classify } from "@/server/gateway/errors";

const answer = (provider: ProviderId, status: number, body: unknown, headers: Record<string, string> = {}) =>
  classify(provider, new APICallError({ message: `Status ${status}`, url: "https://example.com", requestBodyValues: {}, statusCode: status, responseHeaders: headers, responseBody: typeof body === "string" ? body : JSON.stringify(body) }));

describe("a provider that wants money", () => {
  it.each<[ProviderId, number, unknown]>([
    ["gemini", 402, { error: { status: "PAYMENT_REQUIRED" } }],
    ["gemini", 429, { error: { message: "Quota exceeded for metric generate_content_paid_tier_requests" } }],
    ["cloudflare", 402, {}],
    ["cloudflare", 403, { errors: [{ code: 2021, message: "billing" }] }],
    ["openrouter", 402, { error: { message: "Insufficient credits" } }],
    ["groq", 402, {}],
    ["anthropic", 400, { error: { message: "Your credit balance is too low to access the Anthropic API." } }],
    ["anthropic", 402, { error: { type: "billing_error" } }],
  ])("%s (%i) is switched off as a whole", (provider, status, body) => {
    expect(answer(provider, status, body)).toMatchObject({ kind: "billing_required", scope: "provider" });
  });

  it("only for one model leaves the others alone", () => {
    expect(answer("gemini", 429, { error: { message: "Quota exceeded, limit: 0, model: gemini-pro" } })).toMatchObject({ kind: "billing_required", scope: "model" });
    expect(answer("cloudflare", 403, { errors: [{ code: 5035 }] })).toMatchObject({ kind: "billing_required", scope: "model" });
  });
});

describe("a used-up allowance", () => {
  it.each<[ProviderId, number, unknown, "model" | "provider"]>([
    ["gemini", 429, { error: { details: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] } }, "model"],
    ["cloudflare", 429, { errors: [{ code: 4006, message: "you have used up your daily free allocation of 10,000 neurons" }] }, "provider"],
    ["openrouter", 429, { error: { message: "Rate limit exceeded: free-models-per-day" } }, "provider"],
    ["groq", 429, { error: { message: "Rate limit reached on requests per day (RPD): Limit 1000" } }, "model"],
  ])("of %s waits for the reset", (provider, status, body, scope) => {
    expect(answer(provider, status, body)).toMatchObject({ kind: "quota_exhausted", scope });
  });

  it("uses the reset time the provider names", () => {
    const at = Date.now() + 3_600_000;
    const failure = answer("openrouter", 429, { error: { message: "free-models-per-day" } }, { "x-ratelimit-reset": String(at) });
    expect(failure.until?.getTime()).toBe(at);
  });
});

describe("a short pause", () => {
  it("is as long as the provider asks for", () => {
    expect(answer("gemini", 429, { error: { details: [{ quotaId: "GenerateRequestsPerMinute" }, { retryDelay: "7.5s" }] } })).toMatchObject({ kind: "rate_limited", retryAfterMs: 7_500 });
    expect(answer("groq", 429, { error: { message: "tokens per minute (TPM)" } }, { "retry-after": "4" })).toMatchObject({ kind: "rate_limited", retryAfterMs: 4_000 });
  });
});

describe("other problems", () => {
  it("are told apart", () => {
    expect(answer("gemini", 400, { error: { message: "API key not valid" } }).kind).toBe("auth");
    expect(answer("groq", 401, {}).kind).toBe("auth");
    expect(answer("groq", 413, {}).kind).toBe("context_too_long");
    expect(answer("openrouter", 404, {}).kind).toBe("model_unavailable");
    expect(answer("anthropic", 529, {}).kind).toBe("overloaded");
    expect(answer("ollama", 404, { error: "model not found" }).message).toMatch(/ollama pull/);
    expect(classify("ollama", new TypeError("fetch failed")).message).toMatch(/not running/);
  });

  it("never repeat a key that was part of the answer", () => {
    expect(answer("groq", 400, "x").message).not.toContain("gsk_");
    expect(classify("groq", new Error("bad key gsk_abcdefghijklmnopqrstuvwxyz")).message).not.toContain("gsk_abcdefgh");
  });
});
