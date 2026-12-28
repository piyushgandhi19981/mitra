import "server-only";
import { AppError } from "../errors";
import { isPublicAddress } from "../security/safe-fetch";
import { providerById, type ProviderId } from "./catalog";

/**
 * The last line of defence against spending money. Every request to an AI provider passes through
 * this function at the HTTP level, after all other code has run. It does not trust the caller:
 * if a request is not provably on the free list, it is never sent.
 */

export class FreeOnlyViolation extends AppError {
  constructor(message: string) {
    super("free_only", `Blocked to keep Mitra free: ${message}`, 403);
  }
}

export interface GuardTarget {
  provider: ProviderId;
  /** The model this request was approved for. Null for account checks that generate nothing. */
  model: string | null;
  /** Base address of Ollama on this computer or home network. */
  localOrigin?: string;
  /** Cloudflare account the key belongs to. */
  accountId?: string;
}

type Json = Record<string, unknown>;

const GENERATE_PATHS: Record<ProviderId, (target: GuardTarget) => string[]> = {
  gemini: ({ model }) => [`/v1beta/models/${model}:streamGenerateContent`, `/v1beta/models/${model}:generateContent`],
  cloudflare: ({ accountId }) => [`/client/v4/accounts/${accountId}/ai/v1/chat/completions`],
  openrouter: () => ["/api/v1/chat/completions"],
  groq: () => ["/openai/v1/chat/completions"],
  anthropic: () => ["/v1/messages"],
  ollama: () => ["/api/chat"],
};

/** Read-only account and catalogue endpoints that never generate text and cost nothing. */
const INFO_PATHS: Record<ProviderId, RegExp> = {
  gemini: /^\/v1beta\/models$/,
  cloudflare: /^\/client\/v4\/accounts\/[0-9a-f]{32}\/ai\/models\/search$/,
  openrouter: /^\/api\/v1\/(key|models)$/,
  groq: /^\/openai\/v1\/models$/,
  anthropic: /^\/v1\/models$/,
  ollama: /^\/api\/(tags|version)$/,
};

export function assertFree(target: GuardTarget, url: URL, method: string, body: Json | null, headers: Headers): void {
  const provider = providerById(target.provider);
  if (!provider) throw new FreeOnlyViolation("this provider is not on the verified list.");
  assertHost(target, provider.hosts, url);

  if (method === "GET") {
    if (!INFO_PATHS[target.provider].test(url.pathname)) throw new FreeOnlyViolation("this address is not a known free endpoint.");
    return;
  }
  if (method !== "POST" || !target.model || !GENERATE_PATHS[target.provider](target).includes(url.pathname)) {
    throw new FreeOnlyViolation("this address is not a known free endpoint.");
  }
  if (!body) throw new FreeOnlyViolation("the request could not be inspected.");
  assertModel(target, body);
  assertPlainTools(body);
  RULES[target.provider]?.(body, headers);
}

function assertHost(target: GuardTarget, hosts: string[], url: URL): void {
  if (target.provider !== "ollama") {
    if (url.protocol !== "https:" || url.port || !hosts.includes(url.hostname)) throw new FreeOnlyViolation(`${url.hostname} is not an approved address.`);
    return;
  }
  // Local models: loopback or private network only, never Ollama's paid cloud.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const isAddress = /^[\d.]+$/.test(host) || host.includes(":");
  const local = host === "localhost" || host === "host.docker.internal" || host.endsWith(".local") || (isAddress && !isPublicAddress(host));
  if (!local || url.origin !== target.localOrigin) throw new FreeOnlyViolation("local models must run on your own computer or home network.");
}

function assertModel(target: GuardTarget, body: Json): void {
  // Gemini names the model in the address, which was compared above.
  if (target.provider !== "gemini" && body.model !== target.model) throw new FreeOnlyViolation("the model was changed after it was approved.");
  if (target.provider === "ollama") {
    if (/cloud/i.test(target.model!)) throw new FreeOnlyViolation("Ollama cloud models are not local.");
    return;
  }
  if (target.provider === "openrouter") {
    if (!target.model!.endsWith(":free")) throw new FreeOnlyViolation("only OpenRouter models marked “:free” are allowed.");
    return;
  }
  const listed = providerById(target.provider)!.models.some((model) => model.id === target.model);
  if (!listed) throw new FreeOnlyViolation(`${target.model} is not on the verified free list.`);
}

/** Provider-run tools (web search, code execution, …) are billed separately, so only our own functions may be sent. */
function assertPlainTools(body: Json): void {
  const tools = body.tools;
  if (tools === undefined) return;
  if (!Array.isArray(tools)) throw new FreeOnlyViolation("the tool list could not be inspected.");
  for (const tool of tools as Json[]) {
    const isFunction = tool.type === "function" || (tool.type === undefined && "input_schema" in tool) || tool.type === "custom";
    const isGeminiFunctions = Object.keys(tool).every((key) => key === "functionDeclarations");
    if (!isFunction && !isGeminiFunctions) throw new FreeOnlyViolation("provider-run tools can cost money.");
  }
}

const RULES: Partial<Record<ProviderId, (body: Json, headers: Headers) => void>> = {
  openrouter(body) {
    for (const field of ["models", "plugins", "route", "service_tier", "preset"]) {
      if (field in body) throw new FreeOnlyViolation(`“${field}” could route to a paid model.`);
    }
    const price = (body.provider as Json | undefined)?.max_price as Json | undefined;
    if (price?.prompt !== 0 || price.completion !== 0) throw new FreeOnlyViolation("the zero-price limit is missing.");
  },
  groq(body) {
    if (body.service_tier !== undefined && body.service_tier !== "on_demand") throw new FreeOnlyViolation("paid service tiers are not allowed.");
  },
  cloudflare(_body, headers) {
    for (const name of headers.keys()) if (name.startsWith("cf-aig-")) throw new FreeOnlyViolation("AI Gateway requests can be billed.");
  },
  anthropic(body) {
    if (body.speed !== undefined || body.service_tier !== undefined || body.mcp_servers !== undefined || body.container !== undefined) {
      throw new FreeOnlyViolation("premium options are not allowed.");
    }
  },
  gemini(body) {
    if (body.serviceTier !== undefined || body.cachedContent !== undefined) throw new FreeOnlyViolation("paid Gemini options are not allowed.");
  },
};

/** Wraps `fetch` for one approved provider and model. The SDKs only ever receive this version. */
export function guardedFetch(target: GuardTarget, onResponse?: (response: Response) => void): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url ?? String(input));
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? request?.headers);
    assertFree(target, url, method, parseBody(init?.body), headers);
    const response = await fetch(url, { ...init, method, headers, redirect: "error" });
    onResponse?.(response);
    return response;
  };
}

function parseBody(body: unknown): Json | null {
  if (typeof body !== "string") return null;
  try {
    const value: unknown = JSON.parse(body);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/**
 * Some libraries fall back to a paid hosted gateway when they are given a model name instead of a
 * configured model. Mitra never does that; this makes the fallback impossible.
 */
Object.defineProperty(globalThis, "AI_SDK_DEFAULT_PROVIDER", {
  configurable: true,
  get() {
    throw new FreeOnlyViolation("models must come from the verified list.");
  },
});
