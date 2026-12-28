import { generateText } from "ai";
import { describe, expect, it, vi } from "vitest";
import { PROVIDERS, type ProviderId } from "@/server/gateway/catalog";
import { assertFree, FreeOnlyViolation, guardedFetch, type GuardTarget } from "@/server/gateway/guard";

/** The rule that matters most to the owner: no request that could cost money ever leaves the app. */

const account = "0123456789abcdef0123456789abcdef";
const firstModel = (id: ProviderId) => PROVIDERS.find((provider) => provider.id === id)!.models[0]!.id;

const ADDRESS: Record<Exclude<ProviderId, "ollama">, (model: string) => string> = {
  gemini: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
  cloudflare: () => `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`,
  openrouter: () => "https://openrouter.ai/api/v1/chat/completions",
  groq: () => "https://api.groq.com/openai/v1/chat/completions",
  anthropic: () => "https://api.anthropic.com/v1/messages",
};

const FREE_PRICE = { provider: { max_price: { prompt: 0, completion: 0 }, data_collection: "deny" } };

function check(provider: Exclude<ProviderId, "ollama">, change: { model?: string; body?: Record<string, unknown>; url?: string; headers?: Record<string, string>; method?: string } = {}) {
  const model = change.model ?? firstModel(provider);
  const target: GuardTarget = { provider, model, accountId: account };
  const body = { ...(provider === "gemini" ? {} : { model }), ...(provider === "openrouter" ? FREE_PRICE : {}), ...change.body };
  return () => assertFree(target, new URL(change.url ?? ADDRESS[provider](model)), change.method ?? "POST", body, new Headers(change.headers));
}

const hosted = ["gemini", "cloudflare", "openrouter", "groq", "anthropic"] as const;

describe("allowed", () => {
  it.each(hosted)("%s with a verified free model", (provider) => {
    expect(check(provider)).not.toThrow();
  });

  it("our own functions as tools", () => {
    expect(check("groq", { body: { tools: [{ type: "function", function: { name: "web_search" } }] } })).not.toThrow();
    expect(check("gemini", { body: { tools: [{ functionDeclarations: [] }] } })).not.toThrow();
  });
});

describe("blocked", () => {
  it.each(hosted)("%s with a model that is not on the verified list", (provider) => {
    expect(check(provider, { model: "expensive-model-9000" })).toThrow(FreeOnlyViolation);
  });

  it.each(hosted)("%s when the address is changed", (provider) => {
    expect(check(provider, { url: "https://api.openai.com/v1/chat/completions" })).toThrow(FreeOnlyViolation);
    expect(check(provider, { url: ADDRESS[provider](firstModel(provider)).replace("https:", "http:") })).toThrow(FreeOnlyViolation);
    expect(check(provider, { url: `${ADDRESS[provider](firstModel(provider)).split("?")[0]}/../../billing` })).toThrow(FreeOnlyViolation);
  });

  it("a model that is swapped after it was approved", () => {
    expect(check("groq", { body: { model: "another-model" } })).toThrow(/changed after it was approved/);
    expect(check("anthropic", { body: { model: "claude-opus-5-6" } })).toThrow(FreeOnlyViolation);
  });

  it("OpenRouter without the zero price, with paid models or with fallbacks to other models", () => {
    expect(check("openrouter", { body: { provider: {} } })).toThrow(/zero-price/);
    expect(check("openrouter", { body: { provider: { max_price: { prompt: 0, completion: 1 } } } })).toThrow(/zero-price/);
    expect(check("openrouter", { body: { models: ["openai/gpt-5"] } })).toThrow(FreeOnlyViolation);
    expect(check("openrouter", { body: { plugins: [{ id: "web" }] } })).toThrow(FreeOnlyViolation);
    expect(check("openrouter", { model: firstModel("openrouter").replace(":free", "") })).toThrow(FreeOnlyViolation);
  });

  it("tools that providers run and bill themselves", () => {
    expect(check("gemini", { body: { tools: [{ googleSearch: {} }] } })).toThrow(/provider-run tools/);
    expect(check("anthropic", { body: { tools: [{ type: "web_search_20260318", name: "web_search" }] } })).toThrow(/provider-run tools/);
    expect(check("groq", { body: { tools: [{ type: "browser_search" }] } })).toThrow(/provider-run tools/);
  });

  it("faster or priority service levels", () => {
    expect(check("groq", { body: { service_tier: "flex" } })).toThrow(FreeOnlyViolation);
    expect(check("anthropic", { body: { speed: "fast" } })).toThrow(FreeOnlyViolation);
    expect(check("anthropic", { body: { service_tier: "auto" } })).toThrow(FreeOnlyViolation);
    expect(check("cloudflare", { headers: { "cf-aig-gateway-id": "default" } })).toThrow(FreeOnlyViolation);
  });

  it("anything that is not a known request", () => {
    expect(check("groq", { method: "DELETE" })).toThrow(FreeOnlyViolation);
    expect(check("gemini", { method: "GET", url: "https://generativelanguage.googleapis.com/v1beta/cachedContents" })).toThrow(FreeOnlyViolation);
  });
});

describe("local models", () => {
  const local = (origin: string, url: string, model = "qwen3:4b") => () => assertFree({ provider: "ollama", model, localOrigin: origin }, new URL(url), "POST", { model }, new Headers());

  it("may run on this computer or the home network", () => {
    expect(local("http://127.0.0.1:11434", "http://127.0.0.1:11434/api/chat")).not.toThrow();
    expect(local("http://192.168.1.20:11434", "http://192.168.1.20:11434/api/chat")).not.toThrow();
  });

  it("may not be a server on the internet or Ollama's paid cloud", () => {
    expect(local("https://ollama.com", "https://ollama.com/api/chat")).toThrow(FreeOnlyViolation);
    expect(local("http://8.8.8.8:11434", "http://8.8.8.8:11434/api/chat")).toThrow(FreeOnlyViolation);
    expect(local("http://127.0.0.1:11434", "http://127.0.0.1:11434/api/chat", "gpt-oss:120b-cloud")).toThrow(FreeOnlyViolation);
  });
});

describe("the network", () => {
  it("is never touched by a blocked request", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const target: GuardTarget = { provider: "openrouter", model: "openai/gpt-5" };
    await expect(guardedFetch(target)("https://openrouter.ai/api/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "openai/gpt-5" }) })).rejects.toBeInstanceOf(FreeOnlyViolation);
    expect(network).not.toHaveBeenCalled();
    network.mockRestore();
  });

  it("is never reached through the AI library's own paid gateway", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    await expect(generateText({ model: "openai/gpt-5", prompt: "Hello" })).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    network.mockRestore();
  });
});

describe("the provider list", () => {
  it("contains only the verified providers", () => {
    expect(PROVIDERS.map((provider) => provider.id).sort()).toEqual(["anthropic", "cloudflare", "gemini", "groq", "ollama", "openrouter"]);
  });

  it("states the conditions of every provider that needs a key", () => {
    for (const provider of PROVIDERS.filter((entry) => entry.needsKey)) expect(provider.conditions.length, provider.id).toBeGreaterThan(0);
  });
});
