import "server-only";
import { z } from "zod";
import type { ModelView, ProviderView } from "@/shared/types";
import { isVercel } from "../env";
import { PROVIDERS } from "./catalog";
import { guardedFetch } from "./guard";
import { type Connection, connections } from "./providers";
import { creditUsedThisMonth, type QuotaSnapshot, quotaSnapshot, saveReported } from "./quota";
import { restrictionOf } from "./router";

/** What the Models page shows. Unknown allowances stay `null`; nothing is guessed. */
export async function providerViews(userId: string): Promise<ProviderView[]> {
  const connected = await connections(userId);
  const openRouter = connected.find((connection) => connection.provider.id === "openrouter");
  if (openRouter) await refreshOpenRouter(userId, openRouter);
  const quota = await quotaSnapshot(userId);

  return Promise.all(PROVIDERS.map(async (provider): Promise<ProviderView> => {
    const connection = connected.find((entry) => entry.provider.id === provider.id);
    const models = connection?.models ?? provider.models;
    return {
      id: provider.id,
      name: provider.name,
      tagline: provider.tagline,
      guarantee: provider.guarantee,
      conditions: provider.conditions,
      allowance: provider.allowance,
      dataUse: provider.dataUse,
      learnsFromData: provider.learnsFromData,
      keyUrl: provider.keyUrl,
      sources: provider.sources,
      verifiedOn: provider.verifiedOn,
      needsKey: provider.needsKey,
      connected: connection !== undefined,
      keyHint: connection?.hint ?? null,
      enabled: connection?.enabled ?? false,
      shareMemories: connection?.meta.shareMemories ?? !provider.learnsFromData,
      budget: connection?.meta.budgetUsd === undefined ? null : { limitUsd: connection.meta.budgetUsd, usedUsd: await creditUsedThisMonth(userId, provider.id) },
      unavailableReason: unavailableReason(provider.id, connection),
      models: await Promise.all(models.map((model) => modelView(userId, connection, model, provider.id, quota))),
    };
  }));
}

function unavailableReason(id: string, connection: Connection | undefined): string | null {
  if (id !== "ollama" || connection) return null;
  return isVercel()
    ? "Local models work only when Mitra runs on your own computer, not on Vercel."
    : "Ollama is not running. Install it, start it, then run: ollama pull qwen3:4b";
}

async function modelView(userId: string, connection: Connection | undefined, model: Connection["models"][number], provider: Connection["provider"]["id"], quota: QuotaSnapshot): Promise<ModelView> {
  const restriction = connection ? await restrictionOf(userId, connection, model, quota) : null;
  return {
    ref: `${provider}/${model.id}`,
    id: model.id,
    label: model.label,
    description: model.description,
    contextTokens: model.context,
    vision: model.vision,
    availability: !connection?.enabled ? "off" : (restriction?.status ?? "available"),
    reason: restriction?.reason ?? "",
    availableAt: restriction?.until?.toISOString() ?? null,
    limits: model.limits,
    usedToday: quota.usedToday(provider, model.id),
    remainingRequests: quota.reported(provider, model.id)?.remainingRequests ?? null,
  };
}

const allowance = z.object({ data: z.object({ free_model_daily_requests: z.object({ limit: z.number().nullish(), remaining: z.number() }).nullish() }) });
const lastRefresh = new Map<string, number>();

/** OpenRouter is the one provider with an official "how much is left today" endpoint. */
async function refreshOpenRouter(userId: string, connection: Connection): Promise<void> {
  if (Date.now() - (lastRefresh.get(userId) ?? 0) < 60_000) return;
  lastRefresh.set(userId, Date.now());
  try {
    const response = await guardedFetch({ provider: "openrouter", model: null })("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${connection.apiKey}` },
      signal: AbortSignal.timeout(5_000),
    });
    const today = allowance.parse(await response.json()).data.free_model_daily_requests;
    if (today) await saveReported(userId, "openrouter", "*", { remainingRequests: today.remaining, limitRequests: today.limit ?? undefined });
  } catch {
    // The page then simply shows "unknown".
  }
}
