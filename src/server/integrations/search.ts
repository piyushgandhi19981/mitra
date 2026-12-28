import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { providerState } from "../db/schema";
import { AppError } from "../errors";
import { restrictedFetch } from "../security/safe-fetch";
import { readCredential } from "../security/vault";
import { searchWikipedia } from "./wikipedia";

/**
 * Web search without cost: Tavily with the user's own free key, then Tavily's keyless mode, which has
 * no account and therefore nothing to bill, then Wikipedia. Whatever refuses a request is left alone
 * until its allowance resets.
 */

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
}

export interface SearchOutcome {
  results: SearchResult[];
  engine: "tavily" | "tavily-keyless" | "wikipedia";
}

export interface SearchRequest {
  query: string;
  limit: number;
  topic?: "general" | "news" | "finance";
  timeRange?: "day" | "week" | "month" | "year";
  domains?: string[];
}

/** The free plan has 1,000 credits a month. Stopping earlier leaves a margin for searches made elsewhere. */
export const MONTHLY_CREDITS = 950;
const API = "https://api.tavily.com";

type Engine = "tavily" | "tavily-keyless";

const searchReply = z.object({
  results: z.array(z.object({ title: z.string().nullish(), url: z.string(), content: z.string().nullish(), published_date: z.string().nullish() })),
  usage: z.object({ credits: z.number() }).nullish().catch(null),
});
const extractReply = z.object({ results: z.array(z.object({ url: z.string(), raw_content: z.string().nullish() })) });

export async function searchWeb(userId: string, request: SearchRequest, signal: AbortSignal): Promise<SearchOutcome> {
  const body = {
    query: request.query.slice(0, 400), max_results: request.limit, search_depth: "basic", include_usage: true,
    topic: request.topic ?? "general", time_range: request.timeRange, include_domains: request.domains?.slice(0, 10),
  };
  const reply = await callTavily(userId, "/search", body, signal);
  if (reply) {
    const { results } = searchReply.parse(reply.data);
    return { engine: reply.engine, results: results.map((item) => ({ title: item.title?.trim() || item.url, url: item.url, snippet: item.content?.trim() ?? "", publishedAt: item.published_date ?? null })) };
  }
  const articles = await searchWikipedia(request.query, "en", request.limit, signal);
  return { engine: "wikipedia", results: articles.map((article) => ({ title: article.title, url: article.url, snippet: article.summary, publishedAt: null })) };
}

/** Reads a page through Tavily. Only used for addresses that came from its own search results. */
export async function extractPage(userId: string, url: string, signal: AbortSignal): Promise<string | null> {
  const reply = await callTavily(userId, "/extract", { urls: [url], extract_depth: "basic", format: "markdown" }, signal).catch(() => null);
  const page = reply && extractReply.safeParse(reply.data);
  return page?.success ? (page.data.results[0]?.raw_content?.trim() || null) : null;
}

async function callTavily(userId: string, path: string, body: object, signal: AbortSignal): Promise<{ engine: Engine; data: unknown } | null> {
  const key = await readCredential(userId, "tavily");
  const engines: Engine[] = key?.enabled ? ["tavily", "tavily-keyless"] : ["tavily-keyless"];
  for (const engine of engines) {
    if (!(await hasAllowance(userId, engine))) continue;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (engine === "tavily") headers.Authorization = `Bearer ${key!.open()}`;
    else headers["X-Tavily-Access-Mode"] = "keyless";
    const response = await restrictedFetch({})(`${API}${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok && data) {
      const credits = searchReply.safeParse(data);
      await countCredits(userId, engine, (credits.success && credits.data.usage?.credits) || 1);
      return { engine, data };
    }
    await rest(userId, engine, response, data);
  }
  return null;
}

/* ------------------------------------------------------------ allowance */

const month = () => new Date().toISOString().slice(0, 7);
const nextMonth = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1));
const stateOf = (userId: string, engine: Engine) => and(eq(providerState.userId, userId), eq(providerState.provider, engine), eq(providerState.model, "*"));

export interface SearchState {
  usedThisMonth: number;
  until: Date | null;
}

export async function searchState(userId: string, engine: Engine): Promise<SearchState> {
  const db = await getDb();
  const [row] = await db.select().from(providerState).where(stateOf(userId, engine)).limit(1);
  const used = row?.reported.month === month() ? Number(row.reported.credits ?? 0) : 0;
  return { usedThisMonth: used, until: row?.until && row.until.getTime() > Date.now() ? row.until : null };
}

/** A new key starts with a clean slate. */
export async function resetSearch(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(providerState).where(stateOf(userId, "tavily"));
}

async function hasAllowance(userId: string, engine: Engine): Promise<boolean> {
  const state = await searchState(userId, engine);
  return !state.until && (engine !== "tavily" || state.usedThisMonth < MONTHLY_CREDITS);
}

async function countCredits(userId: string, engine: Engine, credits: number): Promise<void> {
  const db = await getDb();
  const current = month();
  await db
    .insert(providerState)
    .values({ userId, provider: engine, model: "*", status: "ok", reported: { month: current, credits } })
    .onConflictDoUpdate({
      target: [providerState.userId, providerState.provider, providerState.model],
      set: {
        status: "ok", until: null, updatedAt: new Date(),
        reported: sql`jsonb_build_object('month', ${current}::text, 'credits', ${credits}::float8 + case when ${providerState.reported}->>'month' = ${current}::text then coalesce((${providerState.reported}->>'credits')::float8, 0) else 0 end)`,
      },
    });
}

/** Leaves an engine alone after it refused a request. It is never retried in a way that could cost money. */
async function rest(userId: string, engine: Engine, response: Response, data: unknown): Promise<void> {
  if (response.status === 401 || response.status === 403) {
    if (engine === "tavily") throw new AppError("invalid_key", "The saved Tavily key is no longer valid. Replace it in Settings → Tools.", 422);
  }
  const asked = z.object({ error: z.object({ retry_after_seconds: z.number() }) }).safeParse(data);
  const seconds = asked.success ? asked.data.error.retry_after_seconds : Number(response.headers.get("retry-after")) || 60;
  const monthly = [402, 432, 433].includes(response.status) && engine === "tavily";
  const until = monthly ? nextMonth() : new Date(Date.now() + Math.min(Math.max(seconds, 30), 86_400) * 1000);
  const db = await getDb();
  const status = monthly ? ("exhausted" as const) : ("cooldown" as const);
  await db
    .insert(providerState)
    .values({ userId, provider: engine, model: "*", status, until })
    .onConflictDoUpdate({ target: [providerState.userId, providerState.provider, providerState.model], set: { status, until, updatedAt: new Date() } });
}
