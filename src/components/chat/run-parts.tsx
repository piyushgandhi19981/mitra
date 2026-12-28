"use client";

import { Check, ExternalLink, FileText, FolderGit2, Minus, ShieldAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, messageOf } from "@/client/api";
import { useFormat, useT } from "@/client/app-context";
import { followRun, seedRun } from "@/client/live-runs";
import { Button, cn } from "@/components/ui";
import type { TextKey, Translate } from "@/i18n";
import { TEXT } from "@/i18n/text";
import { ACTIVE_RUN_STATUSES, type ApprovalView, type RunStatus, type RunSummary, type RunView, type Source, type StepStatus, type StepView, type ToolCallView } from "@/shared/types";
import { sourceHref } from "./answer";

export const isActive = (run: Pick<RunSummary, "status">) => ACTIVE_RUN_STATUSES.includes(run.status);

export const STATUS_TEXT: Record<RunStatus, TextKey> = {
  queued: "statusQueued", running: "statusRunning", waiting_approval: "statusApproval", waiting_quota: "statusQuota",
  paused: "statusPaused", completed: "statusCompleted", failed: "statusFailed", cancelled: "statusCancelled",
};

export const STATUS_TONE: Record<RunStatus, "neutral" | "live" | "good" | "bad"> = {
  queued: "live", running: "live", waiting_approval: "live", waiting_quota: "bad", paused: "neutral", completed: "good", failed: "bad", cancelled: "neutral",
};

/** Mitra's own tools have a translated name. Connected ones bring their own. */
export function toolTitle(t: Translate, tool: Pick<ToolCallView, "name" | "title">): string {
  const key = `tool_${tool.name}`;
  return key in TEXT ? t(key as TextKey) : tool.title;
}

/** Working time so far, counted on while the run is active. */
export function useElapsed(run: Pick<RunSummary, "status" | "activeMs">): number {
  const active = run.status === "running";
  const [base, setBase] = useState({ activeMs: run.activeMs, at: 0, now: 0 });
  useEffect(() => {
    if (!active) return;
    const at = Date.now();
    const tick = () => setBase({ activeMs: run.activeMs, at, now: Date.now() });
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [active, run.activeMs]);
  return active && base.activeMs === run.activeMs ? run.activeMs + (base.now - base.at) : run.activeMs;
}

/** Pause, continue or stop. Continuing opens the live connection again. */
export async function controlRun(run: Pick<RunSummary, "id">, action: "pause" | "resume" | "cancel", model?: string): Promise<void> {
  try {
    const next = await api<RunView>(`/api/runs/${run.id}`, { method: "POST", body: { action, model } });
    seedRun(next);
    if (action === "resume") followRun(run.id);
  } catch (error) {
    toast.error(messageOf(error));
  }
}

/* --------------------------------------------------------------- beads */

/** The steps of a task are beads on a string. They fill with marigold as the work gets done. */
export function Bead({ status, moving = true }: { status: StepStatus; moving?: boolean }) {
  return (
    <span aria-hidden className={cn(
      "relative z-10 flex size-3.5 shrink-0 items-center justify-center rounded-full",
      status === "done" && "bg-live text-canvas",
      status === "active" && cn("border-2 border-live bg-canvas", moving && "animate-pulse-ring"),
      status === "pending" && "border-[1.5px] border-line-strong bg-canvas",
      status === "skipped" && "border-[1.5px] border-line-strong bg-canvas text-faint",
      status === "failed" && "bg-bad text-canvas",
    )}>
      {status === "done" && <Check className="size-2.5" strokeWidth={4} />}
      {status === "failed" && <X className="size-2.5" strokeWidth={4} />}
      {status === "skipped" && <Minus className="size-2.5" strokeWidth={4} />}
    </span>
  );
}

const isPast = (status: StepStatus | undefined) => status === "done" || status === "failed" || status === "skipped";

export function BeadString({ steps, moving }: { steps: StepView[]; moving: boolean }) {
  const t = useT();
  const done = steps.filter((step) => isPast(step.status)).length;
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label={t("progress")} className="flex w-full max-w-64 items-center">
      {steps.map((step, index) => (
        <span key={step.id} className={cn("flex items-center", index > 0 && "flex-1")}>
          {index > 0 && <span className={cn("h-[1.5px] flex-1", isPast(steps[index - 1]?.status) ? "bg-live" : "bg-line-strong")} />}
          <Bead status={step.status} moving={moving} />
        </span>
      ))}
    </div>
  );
}

export function PlanList({ steps, moving }: { steps: StepView[]; moving: boolean }) {
  const t = useT();
  return (
    <ol>
      {steps.map((step, index) => (
        <li key={step.id} className="relative flex gap-3 pb-4 last:pb-0">
          {index < steps.length - 1 && <span aria-hidden className={cn("absolute top-4 bottom-[-4px] left-[6px] w-[1.5px]", isPast(step.status) ? "bg-live" : "bg-line-strong")} />}
          <span className="pt-[3px]"><Bead status={step.status} moving={moving} /></span>
          <div className="min-w-0 flex-1">
            <p className={cn("text-sm", step.status === "active" ? "font-medium" : step.status === "done" ? "" : "text-muted")}>
              {step.title}
              <span className="sr-only"> ({t(`step_${step.status}`)})</span>
            </p>
            {step.status === "active" && step.detail && <p className="mt-0.5 text-[13px] text-faint">{step.detail}</p>}
            {step.findings && (
              <details className="mt-1 text-[13px]">
                <summary className="text-faint hover:text-ink">{t("findings")}</summary>
                <p className="mt-1 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{step.findings}</p>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ----------------------------------------------------------- approvals */

export function ApprovalCard({ approval, onDecided }: { approval: ApprovalView; onDecided?(): void }) {
  const t = useT();
  const format = useFormat();
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const decide = async (decision: "approve" | "deny") => {
    setBusy(decision);
    try {
      const { run } = await api<{ run: RunView }>(`/api/approvals/${approval.id}`, { method: "POST", body: { decision } });
      seedRun(run);
      onDecided?.();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-label={t("approvalTitle")} className="rounded-xl border border-live bg-live-soft p-4">
      <p className="flex items-center gap-2 text-[13px] font-medium text-live-ink"><ShieldAlert className="size-4" aria-hidden />{t("approvalTitle")}</p>
      <p className="mt-1.5 font-medium [overflow-wrap:anywhere]">{approval.title}</p>
      {approval.reason && <p className="mt-0.5 text-sm text-muted">{approval.reason}</p>}
      {approval.details.length > 0 && (
        <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          {approval.details.map((detail) => (
            <div key={detail.label} className="contents">
              <dt className="text-faint">{detail.label}</dt>
              <dd className="max-h-40 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] max-sm:mb-1.5">{detail.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button look="primary" size="sm" busy={busy === "approve"} disabled={busy !== null} onClick={() => decide("approve")}>{t("allowOnce")}</Button>
        <Button size="sm" busy={busy === "deny"} disabled={busy !== null} onClick={() => decide("deny")}>{t("dontAllow")}</Button>
        <span className="text-xs text-muted">{t("approvalUntil", { time: format.full(approval.expiresAt) })}</span>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- sources */

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function SourceList({ sources }: { sources: Source[] }) {
  return (
    <ol className="space-y-0.5">
      {sources.map((source) => {
        const href = sourceHref(source);
        const Icon = source.kind === "file" ? FileText : source.kind === "github" ? FolderGit2 : ExternalLink;
        const line = (
          <>
            <span className="w-5 shrink-0 text-end text-xs text-faint tabular-nums">{source.id}</span>
            <span className="min-w-0 flex-1 truncate">{source.title}</span>
            <span className="shrink-0 truncate text-xs text-faint max-sm:hidden">{source.url ? hostOf(source.url) : source.location}</span>
            <Icon className="size-3.5 shrink-0 text-faint" aria-hidden />
          </>
        );
        const style = "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px]";
        return <li key={source.id}>{href ? <a href={href} target={source.url ? "_blank" : undefined} rel="noopener noreferrer nofollow" className={cn(style, "hover:bg-raise")}>{line}</a> : <span className={style}>{line}</span>}</li>;
      })}
    </ol>
  );
}
