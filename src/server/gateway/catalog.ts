import type { FreeGuarantee } from "@/shared/types";

/**
 * The only models Mitra is allowed to call. Every entry was checked against the provider's official
 * pricing, limits and terms on `verifiedOn`; the evidence is in docs/PROVIDERS.md.
 * Anything that is not listed here is refused by `guard.ts`, whatever the rest of the app asks for.
 */

export type ProviderId = "gemini" | "cloudflare" | "openrouter" | "groq" | "ollama" | "anthropic";

export interface FreeLimits {
  /** Requests per minute, requests per day, tokens per minute, tokens per day. Null: not published. */
  rpm: number | null;
  rpd: number | null;
  tpm: number | null;
  tpd: number | null;
}

export interface CatalogModel {
  id: string;
  label: string;
  description: string;
  context: number;
  maxOutput: number;
  vision: boolean;
  limits: FreeLimits;
  /** Public list price in USD per million tokens. Used to show what the work would have cost, never to pay. */
  listPrice: { input: number; output: number } | null;
  /** "strong" models are tried first for multi-step tasks, "fast" ones for quick questions. */
  tier: "fast" | "strong";
  /** Extra request fields that keep the model quick and thrifty, for example turning long reasoning off. */
  request?: Record<string, unknown>;
}

export interface CatalogProvider {
  id: ProviderId;
  name: string;
  tagline: string;
  guarantee: FreeGuarantee;
  /** What the user confirms before Mitra uses the key. */
  conditions: string[];
  allowance: string;
  dataUse: string;
  /** True when the provider may use prompts to improve its products. Saved memories are then held back by default. */
  learnsFromData: boolean;
  keyUrl: string;
  needsKey: boolean;
  /** Host names this provider may be reached on. Nothing else is ever contacted with its key. */
  hosts: string[];
  /** Most tokens Mitra sends per request. Smaller requests make a token-based allowance last longer. */
  maxInput: number;
  /** Time zone whose midnight resets the daily allowance. */
  resetZone: string;
  sources: Array<{ label: string; url: string }>;
  verifiedOn: string;
  models: CatalogModel[];
}

const limits = (rpm: number | null, rpd: number | null, tpm: number | null, tpd: number | null): FreeLimits => ({ rpm, rpd, tpm, tpd });
const unlimited = limits(null, null, null, null);

/** OpenRouter shares one allowance across all its free models. */
const openRouterLimits = limits(20, 50, null, null);
const groqLimits = limits(10, 100, 8_000, 200_000);
const cloudflareLimits = limits(300, null, null, null);
/** All listed Gemini models share these properties. Google shows the free limits only inside AI Studio. */
const gemini = { context: 1_000_000, maxOutput: 16_000, vision: true, limits: unlimited };

/** Order matters: automatic mode tries providers from top to bottom. */
export const PROVIDERS: CatalogProvider[] = [
  {
    id: "anthropic",
    name: "Claude (included Max credits)",
    tagline: "Uses only the monthly API credit that comes with your Claude Max plan.",
    guarantee: "user_confirmed",
    conditions: [
      "I claimed the included API credit in claude.ai: Settings, Billing, API credits.",
      "The linked Console organisation has no purchased credits and no saved payment method.",
      "Auto-reload is off, so Anthropic refuses requests instead of charging me when the credit ends.",
    ],
    allowance: "The monthly credit of your Max plan. Mitra also stops at the monthly limit you choose.",
    dataUse: "Not used to train models. Not stored by default.",
    learnsFromData: false,
    keyUrl: "https://platform.claude.com/keys/api-keys",
    needsKey: true,
    hosts: ["api.anthropic.com"],
    maxInput: 60_000,
    resetZone: "UTC",
    sources: [
      { label: "Pricing", url: "https://platform.claude.com/docs/en/about-claude/pricing" },
      { label: "Billing page", url: "https://platform.claude.com/spending/billing" },
    ],
    verifiedOn: "2026-12-27",
    models: [
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        description: "Fast and dependable with tools. The lowest-priced current Claude model, so the credit lasts longest.",
        context: 100_000, // The price rises above 100K tokens, so Mitra never goes there.
        maxOutput: 16_000,
        vision: true,
        limits: limits(4_000, null, 2_000_000, null),
        listPrice: { input: 0.1, output: 0.5 },
        tier: "strong",
      },
    ],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    tagline: "The easiest start: one free key, very long context, reads images.",
    guarantee: "user_confirmed",
    conditions: [
      "My key belongs to an AI Studio project without billing: the Projects page shows “Set up billing”, and I will not click it.",
      "I understand that Google may read and learn from what I send on the free tier, so I will not share very private things with it.",
      "I am 18 or older and not in the EU, the UK or Switzerland, where Google does not offer this free tier for apps.",
    ],
    allowance: "Free daily requests for each model. Google does not publish the number; AI Studio shows yours.",
    dataUse: "Google may use free-tier content to improve its products, and people may review it.",
    learnsFromData: true,
    keyUrl: "https://aistudio.google.com/api-keys",
    needsKey: true,
    hosts: ["generativelanguage.googleapis.com"],
    maxInput: 80_000,
    resetZone: "America/Los_Angeles",
    sources: [
      { label: "Pricing", url: "https://ai.google.dev/gemini-api/docs/pricing" },
      { label: "Rate limits", url: "https://ai.google.dev/gemini-api/docs/rate-limits" },
      { label: "Your limits in AI Studio", url: "https://aistudio.google.com/rate-limit" },
    ],
    verifiedOn: "2026-12-27",
    models: [
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", description: "Quick answers for everyday questions.", ...gemini, listPrice: { input: 0.3, output: 2.5 }, tier: "fast" },
      { id: "gemini-helium", label: "Gemini Helium", description: "The newest strong all-rounder. Best for multi-step tasks.", ...gemini, listPrice: { input: 1.5, output: 7.5 }, tier: "strong" },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", description: "Strong at reasoning and long documents.", ...gemini, listPrice: { input: 1.5, output: 7.5 }, tier: "strong" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", description: "Dependable with tools and files.", ...gemini, listPrice: { input: 0.75, output: 3.75 }, tier: "strong" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", description: "Previous generation with its own daily allowance.", ...gemini, listPrice: { input: 0.75, output: 3.75 }, tier: "strong" },
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", description: "Light and quick, a good reserve.", ...gemini, listPrice: { input: 0.25, output: 1.5 }, tier: "fast" },
    ],
  },
  {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    tagline: "10,000 free Neurons every day, roughly 200 assistant steps.",
    guarantee: "hard_stop",
    conditions: [
      "My Cloudflare account is on the Workers Free plan.",
      "I have not bought AI Gateway credits and automatic top-up is off.",
    ],
    allowance: "10,000 Neurons in any 24 hours. Requests fail when they are used up; nothing is billed.",
    dataUse: "Not used to train models.",
    learnsFromData: false,
    keyUrl: "https://dash.cloudflare.com/?to=/:account/ai/workers-ai",
    needsKey: true,
    hosts: ["api.cloudflare.com"],
    maxInput: 18_000,
    resetZone: "UTC",
    sources: [
      { label: "Pricing", url: "https://developers.cloudflare.com/workers-ai/platform/pricing/" },
      { label: "Limits", url: "https://developers.cloudflare.com/workers-ai/platform/limits/" },
    ],
    verifiedOn: "2026-12-27",
    models: [
      {
        id: "@cf/google/gemma-4-26b-a4b-it",
        label: "Gemma 4 26B",
        description: "Good all-rounder that can also look at images.",
        context: 256_000,
        maxOutput: 8_000,
        vision: true,
        limits: cloudflareLimits,
        listPrice: { input: 0.1, output: 0.3 },
        tier: "strong",
        request: { chat_template_kwargs: { enable_thinking: false } },
      },
      {
        id: "@cf/zai-org/glm-4.7-flash",
        label: "GLM 4.7 Flash",
        description: "Quick text model for everyday questions.",
        context: 131_072,
        maxOutput: 8_000,
        vision: false,
        limits: cloudflareLimits,
        listPrice: { input: 0.0605, output: 0.4 },
        tier: "fast",
        request: { chat_template_kwargs: { enable_thinking: false } },
      },
      {
        id: "@cf/openai/gpt-oss-120b",
        label: "GPT-OSS 120B",
        description: "Stronger reasoning. Uses the daily allowance about three times faster.",
        context: 128_000,
        maxOutput: 8_000,
        vision: false,
        limits: cloudflareLimits,
        listPrice: { input: 0.35, output: 0.75 },
        tier: "strong",
        request: { reasoning_effort: "low" },
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter free models",
    tagline: "Large open models, 50 requests a day without a card.",
    guarantee: "price_capped",
    conditions: ["I understand that Mitra only uses models marked “:free” and sends a maximum price of zero with every request."],
    allowance: "50 requests per day and 20 per minute, shared by all free models.",
    dataUse: "Mitra asks for providers that do not collect prompts. Avoid very private data all the same.",
    learnsFromData: false,
    keyUrl: "https://openrouter.ai/settings/keys",
    needsKey: true,
    hosts: ["openrouter.ai"],
    maxInput: 60_000,
    resetZone: "UTC",
    sources: [
      { label: "Free model limits", url: "https://openrouter.ai/docs/api-reference/limits" },
      { label: "Free models", url: "https://openrouter.ai/collections/free-models" },
    ],
    verifiedOn: "2026-12-27",
    models: [
      { id: "z-ai/glm-5.3:free", label: "GLM 5.3 (free)", description: "Strong at planning and tool use.", context: 1_048_576, maxOutput: 16_000, vision: false, limits: openRouterLimits, listPrice: null, tier: "strong" },
      { id: "particle-ai/particle-1:free", label: "Particle 1 (free)", description: "Long context, can look at images.", context: 1_048_576, maxOutput: 16_000, vision: true, limits: openRouterLimits, listPrice: { input: 0.07, output: 0.5 }, tier: "strong" },
      { id: "prime-intellect/intellect-4:free", label: "Intellect 4 (free)", description: "Long context text model.", context: 1_048_576, maxOutput: 16_000, vision: false, limits: openRouterLimits, listPrice: null, tier: "strong" },
      { id: "google/gemma-4-26b-a4b-it:free", label: "Gemma 4 26B (free)", description: "Smaller all-rounder with image support.", context: 262_144, maxOutput: 16_000, vision: true, limits: openRouterLimits, listPrice: null, tier: "strong" },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    tagline: "Very fast answers, small daily allowance.",
    guarantee: "hard_stop",
    conditions: ["My Groq organisation is on the Free plan and has no payment method."],
    allowance: "About 100 requests per day and 8,000 tokens per minute for each model.",
    dataUse: "Not used to train models. Not stored by default.",
    learnsFromData: false,
    keyUrl: "https://console.groq.com/keys",
    needsKey: true,
    hosts: ["api.groq.com"],
    maxInput: 60_000,
    resetZone: "UTC",
    sources: [{ label: "Rate limits", url: "https://console.groq.com/docs/rate-limits" }],
    verifiedOn: "2026-12-27",
    models: [
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", description: "Best for short questions. Its small token limit is too tight for long documents.", context: 131_072, maxOutput: 2_000, vision: false, limits: groqLimits, listPrice: { input: 0.33, output: 0.71 }, tier: "strong", request: { reasoning_effort: "low" } },
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B", description: "The fastest option for quick chats.", context: 131_072, maxOutput: 2_000, vision: false, limits: groqLimits, listPrice: { input: 0.17, output: 0.36 }, tier: "fast", request: { reasoning_effort: "low" } },
    ],
  },
  {
    id: "ollama",
    name: "Ollama on this computer",
    tagline: "Runs on your own machine. No account, no limits, works offline.",
    guarantee: "local",
    conditions: [],
    allowance: "Unlimited. Speed depends on your computer.",
    dataUse: "Nothing leaves your computer.",
    learnsFromData: false,
    keyUrl: "https://ollama.com/download",
    needsKey: false,
    hosts: [],
    maxInput: 60_000,
    resetZone: "UTC",
    sources: [{ label: "Ollama documentation", url: "https://docs.ollama.com" }],
    verifiedOn: "2026-12-27",
    models: [], // Filled at runtime with the models installed on the machine.
  },
];

export const LOCAL_LIMITS = unlimited;
export const OPENROUTER_LIMITS = openRouterLimits;

/** Suggested when Ollama is running but no suitable model is installed. */
export const OLLAMA_SUGGESTION = "qwen3:4b";

/** Free offers change often. After this many days the app asks the user to check for an update. */
export const CATALOG_MAX_AGE_DAYS = 90;

/** Providers that were researched and deliberately left out, shown in the app so the choice is transparent. */
export const REJECTED: Array<{ name: string; reason: string }> = [
  { name: "OpenAI API", reason: "No free text generation. ChatGPT Plus does not include API credit." },
  { name: "Cerebras", reason: "The free tier ended. A trial now needs a verified payment method." },
  { name: "Mistral", reason: "Official pages disagree on whether the free mode still includes API use." },
  { name: "Hugging Face Inference", reason: "Free accounts no longer receive credits." },
  { name: "NVIDIA API Catalog", reason: "Trial only, and prompts are recorded to improve NVIDIA products." },
  { name: "Cohere trial keys", reason: "Not allowed for real use, and trial inputs may be used for research." },
  { name: "GitHub Models", reason: "The service was shut down in July 2026." },
  { name: "Ollama Cloud", reason: "Its accounts are now pay as you go. Ollama on your own computer stays free." },
  { name: "Vercel AI Gateway", reason: "Its free credit needs a payment card on file." },
];

export const providerById = (id: string): CatalogProvider | undefined => PROVIDERS.find((provider) => provider.id === id);

export function catalogAgeDays(now = Date.now()): number {
  const oldest = Math.min(...PROVIDERS.map((provider) => Date.parse(provider.verifiedOn)));
  return Math.floor((now - oldest) / 86_400_000);
}
