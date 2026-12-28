"use client";

import { Activity as ActivityIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { duration, useFormat, useT } from "@/client/app-context";
import { useModelLabel } from "@/components/chat/model-picker";
import { ApprovalCard, isActive, STATUS_TEXT, STATUS_TONE } from "@/components/chat/run-parts";
import { Page, PageSection } from "@/components/shell/page";
import { Badge, cn, Empty, Spinner } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { ApprovalView, RunSummary } from "@/shared/types";

type Filter = "all" | "open" | "finished";
const FILTERS: Array<{ id: Filter; text: TextKey }> = [{ id: "all", text: "filterAll" }, { id: "open", text: "filterOpen" }, { id: "finished", text: "filterFinished" }];
const isFinished = (run: RunSummary) => run.status === "completed" || run.status === "cancelled";

export function ActivityPage() {
  const t = useT();
  const format = useFormat();
  const label = useModelLabel();
  const [filter, setFilter] = useState<Filter>("all");
  const { data: approvals, mutate } = useSWR<{ approvals: ApprovalView[] }>("/api/approvals");
  const { data } = useSWR<{ runs: RunSummary[] }>("/api/runs", { refreshInterval: (latest) => (latest?.runs.some(isActive) ? 4_000 : 30_000) });
  const runs = data?.runs.filter((run) => filter === "all" || (filter === "finished") === isFinished(run));
  return (
    <Page title={t("activity")} intro={t("activityIntro")}>
      {!!approvals?.approvals.length && (
        <PageSection title={t("waitingForYou")}>
          <div className="space-y-3">{approvals.approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} onDecided={() => void mutate()} />)}</div>
        </PageSection>
      )}
      <section>
        <div role="group" aria-label={t("filter")} className="mb-3 flex gap-1">
          {FILTERS.map((entry) => <button key={entry.id} type="button" aria-pressed={filter === entry.id} onClick={() => setFilter(entry.id)} className={cn("h-8 rounded-lg px-3 text-[13px] text-muted hover:bg-raise", filter === entry.id && "bg-raise font-medium text-ink")}>{t(entry.text)}</button>)}
        </div>
        {!runs ? <Spinner label={t("loading")} /> : runs.length === 0 ? <Empty icon={ActivityIcon} title={t("noActivity")}>{t("noActivityDetail")}</Empty> : (
          <ul className="divide-y border-y">
            {runs.map((run) => (
              <li key={run.id}>
                <Link href={`/c/${run.conversationId}`} prefetch={false} className="-mx-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg px-2 py-3 hover:bg-side">
                  <span className="min-w-0 flex-1 basis-64">
                    <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{run.understanding?.objective ?? run.goal}</span>
                    <span className="mt-0.5 block text-xs text-faint">{[format.full(run.createdAt), duration(run.activeMs), run.toolCalls ? t("toolCount", { count: run.toolCalls }) : null, run.model ? label(`${run.provider}/${run.model}`) : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  <Badge tone={STATUS_TONE[run.status]}>{t(STATUS_TEXT[run.status])}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
