import "server-only";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { z } from "zod";
import { isVercel, ollamaUrl } from "../env";
import { AppError, notFound } from "../errors";
import { audit, type RequestMeta } from "../security/audit";
import { deleteCredential, readCredential, readCredentials, saveCredential, updateCredential } from "../security/vault";
import { type CatalogModel, type CatalogProvider, providerById, type ProviderId, PROVIDERS } from "./catalog";
import { localModels, openRouterModels } from "./discovery";
import { classify } from "./errors";
import { guardedFetch, type GuardTarget } from "./guard";
import { createOllamaModel } from "./ollama";
import { clearRestrictions } from "./quota";

/** Connecting providers, storing their keys encrypted and building ready-to-call models. */

const connectionMeta = z.object({
  accountId: z.string().optional(),
  confirmedAt: z.string().optional(),
  budgetUsd: z.number().optional(),
  organization: z.string().optional(),
  shareMemories: z.boolean().optional(),
}).catch({});

export interface Connection {
  provider: CatalogProvider;
  /** Null for providers that need no key. */
  apiKey: string | null;
  hint: string | null;
  enabled: boolean;
  meta: z.infer<typeof connectionMeta>;
  models: CatalogModel[];
}

export const connectSchema = z.object({
  provider: z.string(),
  apiKey: z.string().trim().min(10, "This key looks too short.").max(400),
  accountId: z.string().trim().toLowerCase().regex(/^[0-9a-f]{32}$/, "The account ID has 32 letters and digits.").optional(),
  budgetUsd: z.number().min(1).max(1_000).optional(),
  /** The user ticked every condition shown for this provider. */
  confirmed: z.literal(true, { error: "Please confirm every point first." }),
});

export const updateConnectionSchema = z.object({
  enabled: z.boolean().optional(),
  shareMemories: z.boolean().optional(),
  budgetUsd: z.number().min(1).max(1_000).optional(),
});

const requireProvider = (id: string): CatalogProvider => providerById(id) ?? (() => { throw notFound("Provider"); })();

/** Everything this user has connected. Local models count as connected whenever Ollama is running. */
export async function connections(userId: string): Promise<Connection[]> {
  const saved = await readCredentials(userId, PROVIDERS.map((provider) => provider.id));
  const result = await Promise.all(PROVIDERS.map(async (provider): Promise<Connection | null> => {
    const credential = saved.get(provider.id);
    if (!provider.needsKey) {
      const models = await localModels();
      return models && { provider, apiKey: null, hint: null, enabled: credential?.enabled ?? true, meta: {}, models };
    }
    if (!credential) return null;
    const models = provider.id === "openrouter" ? await openRouterModels(provider) : provider.models;
    return { provider, apiKey: credential.open(), hint: credential.hint, enabled: credential.enabled, meta: connectionMeta.parse(credential.meta), models };
  }));
  return result.filter((connection) => connection !== null);
}

export async function connectProvider(userId: string, input: z.infer<typeof connectSchema>, request: RequestMeta): Promise<void> {
  const provider = requireProvider(input.provider);
  if (!provider.needsKey) throw new AppError("bad_request", "This provider does not need a key.");
  if (provider.id === "cloudflare" && !input.accountId) throw new AppError("invalid_input", "Cloudflare also needs your account ID.", 422);
  const organization = await testKey(provider.id, input.apiKey, input.accountId);

  await saveCredential(userId, provider.id, {
    secret: input.apiKey,
    meta: {
      confirmedAt: new Date().toISOString(),
      ...(input.accountId ? { accountId: input.accountId } : {}),
      ...(provider.id === "anthropic" ? { budgetUsd: input.budgetUsd ?? 20, organization } : {}),
    },
  });
  await clearRestrictions(userId, provider.id);
  await audit("key.saved", userId, { provider: provider.id, confirmed: provider.conditions }, request);
}

export async function updateConnection(userId: string, id: string, input: z.infer<typeof updateConnectionSchema>, request: RequestMeta): Promise<void> {
  const provider = requireProvider(id);
  const { enabled, ...meta } = input;
  const saved = await readCredential(userId, id);
  if (saved) await updateCredential(userId, id, { enabled, meta: { ...saved.meta, ...meta } });
  // Remembers that the user switched local models off, although they need no key.
  else if (!provider.needsKey) await saveCredential(userId, id, { secret: "", hint: "", enabled });
  else throw notFound("Connection");
  // Switching a provider on again is how the user lifts a block after fixing its cause.
  if (enabled) await clearRestrictions(userId, provider.id);
  if (enabled !== undefined) await audit("key.toggled", userId, { provider: id, enabled }, request);
}

export async function disconnectProvider(userId: string, id: string, request: RequestMeta): Promise<void> {
  requireProvider(id);
  await deleteCredential(userId, id);
  await audit("key.removed", userId, { provider: id }, request);
}

const KEY_TESTS: Partial<Record<ProviderId, (key: string, accountId?: string) => { url: string; headers: Record<string, string> }>> = {
  gemini: (key) => ({ url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", headers: { "x-goog-api-key": key } }),
  cloudflare: (key, accountId) => ({ url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search?per_page=1`, headers: { Authorization: `Bearer ${key}` } }),
  openrouter: (key) => ({ url: "https://openrouter.ai/api/v1/key", headers: { Authorization: `Bearer ${key}` } }),
  groq: (key) => ({ url: "https://api.groq.com/openai/v1/models", headers: { Authorization: `Bearer ${key}` } }),
  anthropic: (key) => ({ url: "https://api.anthropic.com/v1/models?limit=1", headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } }),
};

/** Checks a key with a free, read-only request. Nothing is generated. */
async function testKey(provider: ProviderId, key: string, accountId?: string): Promise<string | undefined> {
  const test = KEY_TESTS[provider]!(key, accountId);
  let response: Response;
  try {
    response = await guardedFetch({ provider, model: null })(test.url, { headers: test.headers, signal: AbortSignal.timeout(12_000) });
  } catch (error) {
    throw new AppError("unreachable", classify(provider, error).message, 502);
  }
  if (!response.ok) {
    const problem = response.status === 429 ? "The provider is busy. Please try again in a minute." : "The provider did not accept this key. Please copy it again.";
    throw new AppError("invalid_key", problem, 422);
  }
  return response.headers.get("anthropic-organization-id") ?? undefined;
}

/** A model whose every request goes through the free-only guard. */
export function buildModel(connection: Connection, model: CatalogModel, onResponse?: (response: Response) => void): LanguageModelV4 {
  const provider = connection.provider.id;
  const origin = ollamaUrl();
  const target: GuardTarget = { provider, model: model.id, accountId: connection.meta.accountId, localOrigin: origin ? new URL(origin).origin : undefined };
  const fetch = guardedFetch(target, onResponse);
  const apiKey = connection.apiKey ?? "";
  const compatible = (baseURL: string, extra: Record<string, unknown> = {}) =>
    createOpenAICompatible({ name: provider, baseURL, apiKey, fetch, includeUsage: true, transformRequestBody: (body) => ({ ...body, ...model.request, ...extra }) })(model.id);

  switch (provider) {
    case "gemini":
      return createGoogleGenerativeAI({ apiKey, fetch })(model.id);
    case "anthropic":
      return createAnthropic({ apiKey, fetch })(model.id);
    case "cloudflare":
      return compatible(`https://api.cloudflare.com/client/v4/accounts/${target.accountId}/ai/v1`);
    case "groq":
      return compatible("https://api.groq.com/openai/v1");
    case "openrouter":
      // OpenRouter itself enforces the zero price, and only providers that keep prompts private may answer.
      return compatible("https://openrouter.ai/api/v1", { provider: { max_price: { prompt: 0, completion: 0 }, data_collection: "deny" } });
    case "ollama":
      if (!origin || isVercel()) throw new AppError("model_unavailable", "Local models are only available when Mitra runs on your own computer.");
      return createOllamaModel({ origin, model: model.id, contextTokens: model.context, canThink: "canThink" in model && model.canThink === true, fetch });
  }
}
