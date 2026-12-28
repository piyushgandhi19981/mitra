"use client";

import { Loader2, PanelRight, Pause, Play, Square } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { duration, useFormat, useT } from "@/client/app-context";
import { Button, buttonClass, cn, IconButton, Notice, useConfirm } from "@/components/ui";
import type { RunView } from "@/shared/types";
import { ModelPicker, useModelLabel } from "./model-picker";
import { ApprovalCard, BeadString, controlRun, isActive, STATUS_TEXT, toolTitle, useElapsed } from "./run-parts";

/** The state of one request, shown between the question and the answer. */
export function RunCard({ run, onInspect }: { run: RunView; onInspect(): void }) {
  const t = useT();
  const active = isActive(run);
  const pending = run.approvals.filter((approval) => approval.status === "pending");
  const isTask = run.steps.length > 0 || run.mode === "task";
  return (
    <div className="space-y-3">
      {isTask ? <TaskLine run={run} active={active} onInspect={onInspect} /> : <ChatLine run={run} active={active} onInspect={onInspect} />}
      {pending.map((approval) => <ApprovalCard key={approval.id} approval={approval} />)}
      {run.status === "paused" && !isTask && <Notice title={t("statusPaused")} action={<ContinueButton run={run} />}>{t("pausedDetail")}</Notice>}
      {(run.status === "failed" || run.status === "waiting_quota") && <Trouble run={run} />}
      {run.status === "cancelled" && <p className="text-sm text-faint">{t("cancelledDetail")}</p>}
    </div>
  );
}

function TaskLine({ run, active, onInspect }: { run: RunView; active: boolean; onInspect(): void }) {
  const t = useT();
  const elapsed = useElapsed(run);
  const current = run.steps.findIndex((step) => step.status === "active");
  const step = run.steps[current];
  const tool = run.tools.findLast((call) => call.status === "running");
  if (run.status === "completed") {
    return (
      <button type="button" onClick={onInspect} className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg text-start text-[13px] text-faint hover:text-ink">
        <span className="w-28"><BeadString steps={run.steps} moving={false} /></span>
        <span>{t("taskDone", { steps: run.steps.length, tools: run.toolCalls, time: duration(run.activeMs) })}</span>
        <span className="underline decoration-line-strong underline-offset-4 group-hover:decoration-current">{t("details")}</span>
      </button>
    );
  }
  return (
    <section aria-label={t("progress")} className="rounded-xl border bg-canvas p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">{run.steps.length > 0 ? <BeadString steps={run.steps} moving={active} /> : <span className="flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin text-live" aria-hidden />{t("planning")}</span>}</div>
        <span className="text-[13px] text-faint tabular-nums">{duration(elapsed)}</span>
        <IconButton icon={PanelRight} label={t("details")} onClick={onInspect} className="-my-2 -me-1.5" />
      </div>
      {run.steps.length > 0 && (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-56" aria-live="polite">
            <p className="text-[13px] text-faint">{[step && t("stepOf", { step: current + 1, total: run.steps.length }), (!step || run.status === "paused") && t(STATUS_TEXT[run.status])].filter(Boolean).join(" · ")}</p>
            <p className="font-medium">{step?.title ?? t("writingAnswer")}</p>
            <p className="mt-0.5 text-[13px] text-muted">{active ? (tool ? toolTitle(t, tool) : t("thinking")) : run.status === "paused" ? t("pausedDetail") : t(STATUS_TEXT[run.status])}</p>
          </div>
          {active ? <RunButtons run={run} /> : run.status === "paused" && <ContinueButton run={run} />}
        </div>
      )}
    </section>
  );
}

function ContinueButton({ run }: { run: RunView }) {
  const t = useT();
  return <Button size="sm" look="primary" icon={Play} onClick={() => controlRun(run, "resume")}>{t("continue")}</Button>;
}

export function RunButtons({ run }: { run: RunView }) {
  const t = useT();
  const confirm = useConfirm();
  const [asked, setAsked] = useState<"pause" | "cancel" | null>(null);
  const act = async (action: "pause" | "cancel") => {
    if (action === "cancel" && run.steps.length > 0 && !(await confirm({ title: t("stopTitle"), detail: t("stopDetail"), confirm: t("stop"), danger: true }))) return;
    setAsked(action);
    await controlRun(run, action);
  };
  const waiting = asked !== null && isActive(run);
  return (
    <div className="flex gap-2">
      <Button size="sm" icon={Pause} busy={waiting && asked === "pause"} disabled={waiting} onClick={() => act("pause")}>{t("pause")}</Button>
      <Button size="sm" icon={Square} busy={waiting && asked === "cancel"} disabled={waiting && asked === "cancel"} onClick={() => act("cancel")}>{t("stop")}</Button>
    </div>
  );
}

/** Quick answers get one quiet line instead of a card. */
function ChatLine({ run, active, onInspect }: { run: RunView; active: boolean; onInspect(): void }) {
  const t = useT();
  const tool = run.tools.findLast((call) => call.status === "running");
  const used = run.tools.filter((call) => call.status === "done");
  if (active) {
    if (run.draft) return null;
    return <p aria-live="polite" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin text-live" aria-hidden />{tool ? toolTitle(t, tool) : t("thinking")}</p>;
  }
  if (!used.length) return null;
  const names = [...new Set(used.map((call) => toolTitle(t, call)))];
  return (
    <button type="button" onClick={onInspect} className="text-start text-[13px] text-faint underline decoration-line-strong underline-offset-4 hover:text-ink">
      {names.slice(0, 3).join(" · ")}{names.length > 3 && ` +${names.length - 3}`}
    </button>
  );
}

/** Something stopped the work. Progress is kept, so the user can carry on, also with another model. */
function Trouble({ run }: { run: RunView }) {
  const t = useT();
  const format = useFormat();
  const modelLabel = useModelLabel();
  const [model, setModel] = useState(run.modelPreference);
  const quota = run.status === "waiting_quota";
  const unconnected = run.error?.code === "no_model";
  return (
    <section className={cn("rounded-xl border p-4", quota ? "border-live bg-live-soft" : "border-bad/40 bg-bad-soft")} role="alert">
      <p className="font-medium">{run.error?.message ?? t("statusFailed")}</p>
      <p className="mt-1 text-sm text-muted">
        {quota ? t("quotaDetail") : t("failedDetail")}
        {run.error?.retryAt && ` ${t("resetsAt", { time: format.full(run.error.retryAt) })}`}
        {run.model && !quota && ` ${t("lastModel", { model: modelLabel(`${run.provider}/${run.model}`) })}`}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {unconnected && <Link href="/settings/models" className={buttonClass("primary", "sm")}>{t("connectAction")}</Link>}
        <Button size="sm" look={unconnected ? "outline" : "primary"} icon={Play} onClick={() => controlRun(run, "resume", model)}>{t("continue")}</Button>
        <ModelPicker value={model} onChange={setModel} framed />
      </div>
    </section>
  );
}
