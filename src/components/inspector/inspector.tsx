"use client";

import { AlertTriangle, Play, X } from "lucide-react";
import type { ReactNode } from "react";
import { duration, useFormat, useT } from "@/client/app-context";
import { FileCard } from "@/components/chat/files";
import { useModelLabel } from "@/components/chat/model-picker";
import { RunButtons } from "@/components/chat/run-card";
import { ApprovalCard, controlRun, isActive, PlanList, SourceList, STATUS_TEXT, STATUS_TONE, toolTitle, useElapsed } from "@/components/chat/run-parts";
import { Badge, Button, cn, IconButton } from "@/components/ui";
import type { Translate } from "@/i18n";
import type { RunEventView, RunView, ToolCallView } from "@/shared/types";

/** Everything Mitra did for one request: what it understood, its plan, tools, model, time and cost. */
export function Inspector({ run, onClose }: { run: RunView; onClose(): void }) {
  const t = useT();
  const active = isActive(run);
  const pending = run.approvals.filter((approval) => approval.status === "pending");
  const resumable = run.status === "paused" || run.status === "failed" || run.status === "waiting_quota";
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <h2 className="flex-1 text-sm font-semibold">{t("inspector")}</h2>
        <Badge tone={STATUS_TONE[run.status]}>{t(STATUS_TEXT[run.status])}</Badge>
        <IconButton icon={X} label={t("close")} side="bottom" onClick={onClose} className="-me-2" />
      </header>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {active && <RunButtons run={run} />}
        {resumable && <Button size="sm" look="primary" icon={Play} onClick={() => controlRun(run, "resume")}>{t("continue")}</Button>}
        {pending.map((approval) => <ApprovalCard key={approval.id} approval={approval} />)}
        <Facts run={run} />
        {run.understanding && (
          <Section title={t("understood")}>
            <p className="text-sm">{run.understanding.objective}</p>
            <Points title={t("deliverables")} items={run.understanding.deliverables} />
            <Points title={t("assumptions")} items={run.understanding.assumptions} />
          </Section>
        )}
        {run.steps.length > 0 && <Section title={t("plan")}><PlanList steps={run.steps} moving={active} /></Section>}
        {run.tools.length > 0 && (
          <Section title={t("toolsUsed")} count={run.tools.length}>
            <ul className="-mx-2">{run.tools.map((tool) => <ToolRow key={tool.id} tool={tool} />)}</ul>
          </Section>
        )}
        {run.files.length > 0 && <Section title={t("files")} count={run.files.length}><div className="space-y-2">{run.files.map((file) => <FileCard key={file.id} file={file} />)}</div></Section>}
        {run.sources.length > 0 && <Section title={t("sources")} count={run.sources.length}><div className="-mx-2"><SourceList sources={run.sources} /></div></Section>}
        {run.events.length > 0 && <Timeline events={run.events} />}
      </div>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 flex items-baseline gap-1.5 text-[13px] font-semibold">{title}{count !== undefined && <span className="font-normal text-faint tabular-nums">{count}</span>}</h3>
      {children}
    </section>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2.5 text-[13px]">
      <p className="text-faint">{title}</p>
      <ul className="mt-0.5 list-disc ps-4 text-muted marker:text-line-strong">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  );
}

function Facts({ run }: { run: RunView }) {
  const t = useT();
  const format = useFormat();
  const label = useModelLabel();
  const elapsed = useElapsed(run);
  const facts: Array<[string, string, string?]> = [
    [t("model"), run.model ? label(`${run.provider}/${run.model}`) : t("notYet")],
    [t("workingTime"), duration(elapsed)],
    [t("tokens"), t("tokensInOut", { input: format.compact(run.inputTokens), output: format.compact(run.outputTokens) })],
    [t("aiCalls"), format.number(run.modelCalls)],
    [t("costActual"), "₹0"],
    [t("costList"), run.listCostUsd === null ? t("unknown") : `$${run.listCostUsd < 0.01 ? run.listCostUsd.toFixed(4) : run.listCostUsd.toFixed(2)}`, t("costListHint")],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-side px-3.5 py-3">
      {facts.map(([name, value, hint]) => (
        <div key={name} title={hint} className="min-w-0">
          <dt className="text-xs text-faint">{name}</dt>
          <dd className="truncate text-sm font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const TOOL_STATE: Record<ToolCallView["status"], { text: Parameters<Translate>[0]; tone: string }> = {
  pending: { text: "toolPending", tone: "bg-line-strong" },
  awaiting_approval: { text: "toolAwaiting", tone: "bg-live" },
  running: { text: "toolRunning", tone: "bg-live animate-pulse-ring" },
  done: { text: "toolDone", tone: "bg-good" },
  error: { text: "toolError", tone: "bg-bad" },
  denied: { text: "toolDenied", tone: "bg-bad" },
  interrupted: { text: "toolInterrupted", tone: "bg-bad" },
};

function ToolRow({ tool }: { tool: ToolCallView }) {
  const t = useT();
  const state = TOOL_STATE[tool.status];
  return (
    <li>
      <details className="group rounded-lg open:bg-side">
        <summary className="flex list-none items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-raise [&::-webkit-details-marker]:hidden">
          <span className={cn("size-2 shrink-0 rounded-full", state.tone)} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{toolTitle(t, tool)}<span className="sr-only"> ({t(state.text)})</span></span>
            {tool.summary && <span className="block truncate text-xs text-faint">{tool.summary}</span>}
          </span>
          {tool.attempts > 1 && <span className="shrink-0 text-xs text-live-ink">{t("attempts", { count: tool.attempts })}</span>}
          {tool.durationMs > 0 && <span className="shrink-0 text-xs text-faint tabular-nums">{duration(tool.durationMs)}</span>}
        </summary>
        <div className="space-y-2 px-2 pt-1 pb-3 text-xs">
          <Raw title={t("toolInput")} text={JSON.stringify(tool.input, null, 2)} />
          {tool.output && <Raw title={t("toolOutput")} text={tool.output} />}
          <p className="font-mono text-[11px] text-faint">{tool.name}</p>
        </div>
      </details>
    </li>
  );
}

const Raw = ({ title, text }: { title: string; text: string }) => (
  <div>
    <p className="mb-1 text-faint">{title}</p>
    <pre className="max-h-56 overflow-auto rounded-lg border bg-canvas p-2.5 font-mono text-[11px] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</pre>
  </div>
);

const TROUBLE = new Set<RunEventView["type"]>(["model_error", "tool_failed", "tool_retried", "failed", "quota_exhausted"]);

function Timeline({ events }: { events: RunEventView[] }) {
  const t = useT();
  const format = useFormat();
  const label = useModelLabel();
  const troubles = events.filter((event) => TROUBLE.has(event.type)).length;
  return (
    <details>
      <summary className="text-[13px] font-semibold">
        {t("timeline")}
        {troubles > 0 && <span className="ms-2 inline-flex items-center gap-1 font-normal text-live-ink"><AlertTriangle className="size-3.5" aria-hidden />{t("troubles", { count: troubles })}</span>}
      </summary>
      <ol className="mt-2 space-y-1.5 text-[13px]">
        {events.map((event) => (
          <li key={event.id} className="flex gap-3">
            <time className="w-16 shrink-0 text-xs leading-5 text-faint tabular-nums">{format.time(event.at)}</time>
            <span className={cn("min-w-0 [overflow-wrap:anywhere]", TROUBLE.has(event.type) ? "text-live-ink" : "text-muted")}>{describe(t, event, label)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function describe(t: Translate, { type, data }: RunEventView, label: (ref: string) => string): string {
  const text = (key: string) => (typeof data[key] === "string" ? (data[key] as string) : "");
  const number = (key: string) => (typeof data[key] === "number" ? (data[key] as number) : 0);
  const tool = () => toolTitle(t, { name: text("tool"), title: text("tool").replaceAll("_", " ") });
  switch (type) {
    case "understood": return t("eventUnderstood");
    case "planned": return t("eventPlanned", { count: Array.isArray(data.steps) ? data.steps.length : 0 });
    case "step_started": return t("eventStepStarted", { step: text("step") });
    case "step_finished": return t(data.outcome === "done" ? "eventStepDone" : "eventStepSkipped", { step: text("step") });
    case "model_call": return t("eventModelCall", { model: label(text("model")), time: duration(number("durationMs")), tokens: number("inputTokens") + number("outputTokens") });
    case "model_error": return text("model") ? `${label(text("model"))}: ${text("message")}` : text("message");
    case "model_switched": return t("eventSwitched", { from: label(text("from")), to: label(text("to")) });
    case "tool_started": return t("eventToolStarted", { tool: tool() });
    case "tool_finished": return t("eventToolFinished", { tool: tool(), summary: text("summary") });
    case "tool_failed": return t("eventToolFailed", { tool: tool(), reason: text("reason") });
    case "tool_retried": return t("eventToolRetried", { tool: tool(), attempt: number("attempt"), reason: text("reason") });
    case "approval_requested": return t("eventApprovalAsked", { title: text("title") });
    case "approval_decided": return t(data.decision === "approve" ? "eventApproved" : "eventDenied", { title: text("title") });
    case "file_created": return t("eventFile", { name: text("name") });
    case "paused": return t("statusPaused");
    case "resumed": return t("eventResumed");
    case "checkpoint": return t("eventCheckpoint");
    case "nudged": return t("eventNudged");
    case "quota_exhausted": return t("statusQuota");
    case "completed": return t("statusCompleted");
    case "cancelled": return t("statusCancelled");
    case "failed": return text("reason") || t("statusFailed");
  }
}
