"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { useFormat, useT } from "@/client/app-context";
import { useProviders } from "@/components/chat/model-picker";
import { Page, PageSection } from "@/components/shell/page";
import { Badge, cn, Spinner } from "@/components/ui";
import type { ModelView, UsageDay, UsageView } from "@/shared/types";

export function UsagePage() {
  const t = useT();
  const format = useFormat();
  const { data } = useSWR<UsageView>("/api/usage");
  if (!data) return <Page title={t("usage")}><Spinner label={t("loading")} /></Page>;
  const { totals, runs } = data;
  const tiles: Array<[string, string, string?]> = [
    [t("costActual"), "₹0", t("costActualNote")],
    [t("costList"), `$${totals.listCostUsd.toFixed(totals.listCostUsd > 0 && totals.listCostUsd < 1 ? 3 : 2)}`, t("costListNote")],
    [t("requests"), format.number(totals.requests)],
    [t("tokens"), format.compact(totals.inputTokens + totals.outputTokens), t("tokensInOut", { input: format.compact(totals.inputTokens), output: format.compact(totals.outputTokens) })],
    [t("finishedTasks"), format.number(runs.completed), runs.failed ? t("failedTasks", { count: runs.failed }) : undefined],
  ];
  return (
    <Page title={t("usage")} intro={t("usageIntro")}>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-line sm:grid-cols-5">
        {tiles.map(([name, value, note]) => (
          <div key={name} className="bg-canvas px-4 py-3.5 last:max-sm:col-span-2">
            <dt className="text-xs text-faint">{name}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight">{value}</dd>
            {note && <dd className="mt-0.5 text-xs text-faint">{note}</dd>}
          </div>
        ))}
      </dl>
      <PageSection title={t("requestsPerDay")}><DayBars days={data.days} value={(day) => day.requests} unit={t("requests")} /></PageSection>
      <PageSection title={t("tokensPerDay")}><DayBars days={data.days} value={(day) => day.inputTokens + day.outputTokens} unit={t("tokens")} /></PageSection>
      <Allowances />
      {data.byModel.length > 0 && (
        <PageSection title={t("byModel")}>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-side text-xs text-faint">
                <tr>{[t("model"), t("requests"), t("errors"), t("tokensIn"), t("tokensOut")].map((head, index) => <th key={head} scope="col" className={cn("px-3.5 py-2 font-medium whitespace-nowrap", index ? "text-end" : "text-start")}>{head}</th>)}</tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {data.byModel.map((row) => (
                  <tr key={`${row.provider}/${row.model}`}>
                    <td className="px-3.5 py-2.5"><span className="block font-medium">{row.label}</span><span className="text-xs text-faint">{row.provider}</span></td>
                    <td className="px-3.5 py-2.5 text-end">{format.number(row.requests)}</td>
                    <td className="px-3.5 py-2.5 text-end">{format.number(row.errors)}</td>
                    <td className="px-3.5 py-2.5 text-end">{row.estimated && "≈ "}{format.compact(row.inputTokens)}</td>
                    <td className="px-3.5 py-2.5 text-end">{row.estimated && "≈ "}{format.compact(row.outputTokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PageSection>
      )}
    </Page>
  );
}

/** One measure over time. Every day can be reached with the pointer or the keyboard. */
function DayBars({ days, value, unit }: { days: UsageDay[]; value(day: UsageDay): number; unit: string }) {
  const t = useT();
  const format = useFormat();
  const [focus, setFocus] = useState<string | null>(null);
  const highest = Math.max(...days.map(value));
  const shown = days.find((day) => day.day === focus);
  const label = (day: UsageDay) => format.day(`${day.day}T12:00:00Z`);
  if (highest === 0) return <p className="rounded-xl border px-4 py-8 text-center text-sm text-faint">{t("noUsage")}</p>;
  return (
    <figure className="rounded-xl border px-4 pt-3 pb-2">
      <p className="h-5 text-[13px] text-muted tabular-nums" aria-live="polite">{shown ? `${label(shown)}: ${format.number(value(shown))} ${unit}` : t("highest", { value: format.number(highest) })}</p>
      <div className="mt-2 flex h-28 items-end gap-0.5 border-b" onMouseLeave={() => setFocus(null)}>
        {days.map((day) => (
          <button key={day.day} type="button" aria-label={`${label(day)}: ${format.number(value(day))} ${unit}`} onMouseEnter={() => setFocus(day.day)} onFocus={() => setFocus(day.day)} onBlur={() => setFocus(null)} className="flex h-full flex-1 items-end justify-center rounded-t outline-offset-0">
            <span className={cn("block w-full max-w-6 rounded-t bg-chart transition-opacity", focus && focus !== day.day && "opacity-45")} style={{ height: value(day) ? `max(3px, ${(value(day) / highest) * 100}%)` : 0 }} />
          </button>
        ))}
      </div>
      <figcaption className="flex justify-between pt-1.5 text-xs text-faint"><span>{label(days[0]!)}</span><span>{t("today")}</span></figcaption>
    </figure>
  );
}

/** What is left of each free allowance. Only numbers the provider published or reported are shown. */
function Allowances() {
  const t = useT();
  const format = useFormat();
  const { data } = useProviders();
  const connected = data?.providers.filter((provider) => provider.connected && provider.models.length > 0) ?? [];
  const left = (model: ModelView) => {
    if (model.remainingRequests !== null) return t("leftReported", { count: format.number(model.remainingRequests) });
    if (model.limits.rpd !== null) return t("ofLimit", { used: format.number(model.usedToday.requests), limit: format.number(model.limits.rpd) });
    return t("unknown");
  };
  return (
    <PageSection title={t("allowances")} detail={t("allowancesDetail")} actions={<Link href="/settings/models" className="text-[13px] text-muted underline underline-offset-4 hover:text-ink">{t("manageModels")}</Link>}>
      {connected.length === 0 ? <p className="rounded-xl border px-4 py-8 text-center text-sm text-faint">{t("noProviders")}</p> : (
        <ul className="divide-y rounded-xl border">
          {connected.map((provider) => (
            <li key={provider.id} className="px-4 py-3">
              <p className="text-sm font-medium">{provider.name}</p>
              {provider.budget && <p className="text-xs text-faint">{t("budgetUsed", { used: provider.budget.usedUsd.toFixed(2), limit: provider.budget.limitUsd.toFixed(0) })}</p>}
              <ul className="mt-1.5 space-y-1.5">
                {provider.models.map((model) => (
                  <li key={model.ref} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
                    <span className="min-w-40 flex-1">{model.label}</span>
                    <span className="text-faint tabular-nums">{t("usedToday", { count: format.number(model.usedToday.requests) })}</span>
                    <span className="text-faint tabular-nums">{provider.guarantee === "local" ? t("unlimited") : `${t("remaining")}: ${left(model)}`}</span>
                    <AvailabilityBadge model={model} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}

export function AvailabilityBadge({ model }: { model: ModelView }) {
  const t = useT();
  const format = useFormat();
  const tone = model.availability === "available" ? "good" : model.availability === "off" ? "neutral" : model.availability === "cooldown" ? "live" : "bad";
  return <span title={model.reason || undefined}><Badge tone={tone}>{t(`availability_${model.availability}`)}{model.availableAt && model.availability !== "available" && ` · ${format.short(model.availableAt)}`}</Badge></span>;
}
