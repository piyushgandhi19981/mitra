import "server-only";
import { z } from "zod";
import type { IntegrationsView } from "@/shared/types";
import { AppError } from "../errors";
import { githubStatus } from "../github/connection";
import { audit, type RequestMeta } from "../security/audit";
import { safeFetch } from "../security/safe-fetch";
import { deleteCredential, readCredential, saveCredential } from "../security/vault";
import { MONTHLY_CREDITS, resetSearch, searchState } from "./search";

/** Optional connections that make the tools better. Mitra works without any of them. */

export const searchKeySchema = z.object({ key: z.string().trim().regex(/^tvly-[\w-]{10,200}$/, 'A Tavily key starts with "tvly-".') });

export async function integrationsView(userId: string): Promise<IntegrationsView> {
  const [github, key] = await Promise.all([githubStatus(userId), readCredential(userId, "tavily")]);
  const state = await searchState(userId, key ? "tavily" : "tavily-keyless");
  return {
    github,
    search: { connected: key !== null, hint: key?.hint ?? null, usedThisMonth: state.usedThisMonth, monthlyLimit: MONTHLY_CREDITS, pausedUntil: state.until?.toISOString() ?? null },
  };
}

export async function saveSearchKey(userId: string, key: string, request: RequestMeta): Promise<void> {
  // Asking for the usage statistics is free and shows whether the key works.
  const response = await safeFetch("https://api.tavily.com/usage", { headers: { Authorization: `Bearer ${key}` }, timeoutMs: 10_000 });
  if (response.status === 401 || response.status === 403) throw new AppError("invalid_key", "Tavily did not accept this key. Please copy it again.", 422);
  await saveCredential(userId, "tavily", { secret: key });
  await resetSearch(userId);
  await audit("key.saved", userId, { provider: "tavily" }, request);
}

export async function removeSearchKey(userId: string, request: RequestMeta): Promise<void> {
  if (await deleteCredential(userId, "tavily")) await audit("key.removed", userId, { provider: "tavily" }, request);
}
