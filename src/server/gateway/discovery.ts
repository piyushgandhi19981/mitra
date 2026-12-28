import "server-only";
import { z } from "zod";
import { ollamaUrl } from "../env";
import { type CatalogModel, type CatalogProvider, LOCAL_LIMITS, OPENROUTER_LIMITS } from "./catalog";
import { guardedFetch } from "./guard";

/**
 * Two providers have changing model lists. OpenRouter rotates its free models, and Ollama offers
 * whatever is installed on the computer. Everything found here still has to pass the free-only guard.
 */

const cache = new Map<string, { at: number; models: CatalogModel[] }>();

async function cached(key: string, maxAgeMs: number, load: () => Promise<CatalogModel[]>): Promise<CatalogModel[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.models;
  const models = await load();
  cache.set(key, { at: Date.now(), models });
  return models;
}

const price = z.union([z.string(), z.number()]).transform(Number);
const openRouterModel = z.object({
  id: z.string(),
  name: z.string(),
  context_length: z.number(),
  pricing: z.record(z.string(), z.unknown()).and(z.object({ prompt: price, completion: price })),
  architecture: z.object({ input_modalities: z.array(z.string()).default([]), output_modalities: z.array(z.string()).default([]) }),
  supported_parameters: z.array(z.string()).default([]),
  top_provider: z.object({ max_completion_tokens: z.number().nullish() }).nullish(),
});

export async function openRouterModels(provider: CatalogProvider): Promise<CatalogModel[]> {
  try {
    return await cached("openrouter", 6 * 3_600_000, async () => {
      const response = await guardedFetch({ provider: "openrouter", model: null })("https://openrouter.ai/api/v1/models?supported_parameters=tools", { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const list = z.object({ data: z.array(z.unknown()) }).parse(await response.json());
      const live = list.data.flatMap((entry) => {
        const parsed = openRouterModel.safeParse(entry);
        return parsed.success && isUsable(parsed.data) ? [parsed.data] : [];
      });
      const known = provider.models.filter((model) => live.some((entry) => entry.id === model.id));
      const found = live
        .filter((entry) => !provider.models.some((model) => model.id === entry.id))
        .sort((a, b) => b.context_length - a.context_length)
        .map((entry): CatalogModel => ({
          id: entry.id,
          label: entry.name,
          description: "Free model currently offered on OpenRouter.",
          context: entry.context_length,
          maxOutput: Math.min(entry.top_provider?.max_completion_tokens ?? 8_000, 16_000),
          vision: entry.architecture.input_modalities.includes("image"),
          limits: OPENROUTER_LIMITS,
          listPrice: null,
          tier: "strong",
        }));
      return [...known, ...found].slice(0, 12);
    });
  } catch {
    return provider.models;
  }
}

function isUsable(model: z.infer<typeof openRouterModel>): boolean {
  const free = Object.values(model.pricing).every((value) => Number(value) === 0);
  const modalities = model.architecture.output_modalities;
  // Tiny models and single-purpose ones ("toolcall") cannot hold a conversation.
  return model.id.endsWith(":free") && free && modalities.includes("text") && modalities.length === 1 && model.context_length >= 32_000 && !/toolcall|guard|1\.\d+b/i.test(model.id);
}

const ollamaTags = z.object({
  models: z.array(z.object({
    name: z.string(),
    remote_model: z.string().optional(),
    capabilities: z.array(z.string()).optional(),
    details: z.object({ parameter_size: z.string().default(""), context_length: z.number().optional() }).partial().optional(),
  })),
});

/** Larger contexts need much more memory, so this is a safe default for ordinary laptops. */
const localContext = () => Number(process.env.OLLAMA_CONTEXT_LENGTH) || 16_384;

export interface LocalModel extends CatalogModel {
  canThink: boolean;
}

/** Installed models that can use tools. Null when Ollama is not running. */
export async function localModels(): Promise<LocalModel[] | null> {
  const origin = ollamaUrl();
  if (!origin) return null;
  try {
    return (await cached(`ollama:${origin}`, 10_000, async () => {
      const response = await guardedFetch({ provider: "ollama", model: null, localOrigin: new URL(origin).origin })(`${origin}/api/tags`, { signal: AbortSignal.timeout(2_500) });
      const { models } = ollamaTags.parse(await response.json());
      return models
        .filter((model) => model.capabilities?.includes("tools") && !model.remote_model && !/cloud/i.test(model.name))
        .map((model): LocalModel => ({
          id: model.name,
          label: model.name,
          description: model.details?.parameter_size ? `${model.details.parameter_size} parameters, installed on this computer.` : "Installed on this computer.",
          context: Math.min(model.details?.context_length ?? localContext(), localContext()),
          maxOutput: 4_096,
          vision: model.capabilities?.includes("vision") ?? false,
          canThink: model.capabilities?.includes("thinking") ?? false,
          limits: LOCAL_LIMITS,
          listPrice: null,
          tier: "strong",
        }));
    })) as LocalModel[];
  } catch {
    return null;
  }
}
