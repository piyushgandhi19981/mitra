import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import type { UsageView } from "@/shared/types";
import { getDb } from "../db/client";
import { modelCalls, runs } from "../db/schema";
import { providerById } from "../gateway/catalog";

/** Usage accounting for the last days, from Mitra's own log of model calls. */

export async function usage(userId: string, timezone: string, days = 14): Promise<UsageView> {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86_400_000);
  const mine = and(eq(modelCalls.userId, userId), gte(modelCalls.createdAt, since));
  const day = sql<string>`to_char(${modelCalls.createdAt} at time zone ${timezone}, 'YYYY-MM-DD')`;
  const totals = {
    requests: sql<number>`count(*)::int`,
    inputTokens: sql<number>`coalesce(sum(${modelCalls.inputTokens}), 0)::float8`,
    outputTokens: sql<number>`coalesce(sum(${modelCalls.outputTokens}), 0)::float8`,
  };
  const [byDay, byModel, statuses] = await Promise.all([
    db.select({ day, ...totals }).from(modelCalls).where(mine).groupBy(sql`1`),
    db
      .select({
        provider: modelCalls.provider, model: modelCalls.model, ...totals,
        errors: sql<number>`(count(*) filter (where ${modelCalls.status} = 'error'))::int`,
        estimated: sql<boolean>`coalesce(bool_or(${modelCalls.estimated}), false)`,
        listCostUsd: sql<number>`coalesce(sum(${modelCalls.listCostUsd}), 0)::float8`,
      })
      .from(modelCalls)
      .where(mine)
      .groupBy(modelCalls.provider, modelCalls.model)
      .orderBy(sql`count(*) desc`),
    db.select({ status: runs.status, count: sql<number>`count(*)::int` }).from(runs).where(and(eq(runs.userId, userId), gte(runs.createdAt, since))).groupBy(runs.status),
  ]);

  const known = new Map(byDay.map((row) => [row.day, row]));
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const timeline = Array.from({ length: days }, (_, index) => {
    const date = format.format(new Date(Date.now() - (days - 1 - index) * 86_400_000));
    return known.get(date) ?? { day: date, requests: 0, inputTokens: 0, outputTokens: 0 };
  });
  const sum = (pick: (row: (typeof byModel)[number]) => number) => byModel.reduce((total, row) => total + Number(pick(row)), 0);
  const ended = (...wanted: string[]) => statuses.filter((row) => wanted.includes(row.status)).reduce((total, row) => total + row.count, 0);
  const all = statuses.reduce((total, row) => total + row.count, 0);
  return {
    totals: { requests: sum((row) => row.requests), inputTokens: sum((row) => row.inputTokens), outputTokens: sum((row) => row.outputTokens), listCostUsd: sum((row) => row.listCostUsd), actualCostUsd: 0 },
    days: timeline,
    byModel: byModel.map((row) => ({
      provider: providerById(row.provider)?.name ?? row.provider,
      model: row.model,
      label: providerById(row.provider)?.models.find((model) => model.id === row.model)?.label ?? row.model,
      requests: row.requests, errors: row.errors, inputTokens: Number(row.inputTokens), outputTokens: Number(row.outputTokens), estimated: row.estimated,
    })),
    runs: { completed: ended("completed"), failed: ended("failed"), other: all - ended("completed", "failed") },
  };
}
