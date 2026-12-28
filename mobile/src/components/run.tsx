import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Pressable, ScrollView, View } from "react-native";
import type { ApprovalView, ProviderView, RunStatus, RunView, Source, StepStatus, StepView } from "@shared/types";
import { api } from "@/lib/api";
import { duration, messageOf, toolTitle, useFormat, useT } from "@/lib/i18n";
import { hostOf, openLink, safeUrl } from "@/lib/links";
import { followRun, isActive, seedRun } from "@/lib/live-runs";
import { useLoad } from "@/lib/load";
import type { TextKey } from "@/lib/text";
import { useColors } from "@/lib/theme";
import { confirm, notify } from "./feedback";
import { Button, Icon, IconButton, Notice, Option, Sheet, Spinner, Txt } from "./ui";

export const STATUS_TEXT: Record<RunStatus, TextKey> = {
  queued: "statusQueued", running: "statusRunning", waiting_approval: "statusApproval", waiting_quota: "statusQuota",
  paused: "statusPaused", completed: "statusCompleted", failed: "statusFailed", cancelled: "statusCancelled",
};

/** Working time so far, counted on while the run is active. */
export function useElapsed(run: Pick<RunView, "status" | "activeMs">): number {
  const running = run.status === "running";
  const [extra, setExtra] = useState({ base: run.activeMs, ms: 0 });
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const timer = setInterval(() => setExtra({ base: run.activeMs, ms: Date.now() - start }), 1_000);
    return () => clearInterval(timer);
  }, [running, run.activeMs]);
  return run.activeMs + (running && extra.base === run.activeMs ? extra.ms : 0);
}

/* --------------------------------------------------------------- beads */

function usePulse(on: boolean): Animated.Value {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) return;
    let loop: Animated.CompositeAnimation | null = null;
    let stopped = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (reduced || stopped) return;
      loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1_600, useNativeDriver: true }));
      loop.start();
    });
    return () => {
      stopped = true;
      loop?.stop();
      pulse.setValue(0);
    };
  }, [on, pulse]);
  return pulse;
}

const BEAD = 15;

/** The steps of a task are beads on a string. They fill with marigold as the work gets done. */
function Bead({ status, moving }: { status: StepStatus; moving: boolean }) {
  const c = useColors();
  const active = status === "active";
  const pulse = usePulse(active && moving);
  const filled = status === "done" ? c.live : status === "failed" ? c.bad : null;
  return (
    <View style={{ width: BEAD, height: BEAD }}>
      {active && moving && <Animated.View style={{ position: "absolute", width: BEAD, height: BEAD, borderRadius: BEAD / 2, backgroundColor: c.live, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2] }) }] }} />}
      <View style={{ width: BEAD, height: BEAD, borderRadius: BEAD / 2, alignItems: "center", justifyContent: "center", backgroundColor: filled ?? c.canvas, borderWidth: filled ? 0 : active ? 2.5 : 1.5, borderColor: active ? c.live : c.lineStrong }}>
        {status === "done" && <Icon name="check" size={10} tone="canvas" />}
        {status === "failed" && <Icon name="x" size={10} tone="canvas" />}
        {status === "skipped" && <Icon name="minus" size={9} tone="faint" />}
      </View>
    </View>
  );
}

const isPast = (status: StepStatus | undefined) => status === "done" || status === "failed" || status === "skipped";

export function BeadString({ steps, moving }: { steps: StepView[]; moving: boolean }) {
  const c = useColors();
  const t = useT();
  const done = steps.filter((step) => isPast(step.status)).length;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={t("progress")} accessibilityValue={{ min: 0, max: steps.length, now: done }} style={{ flexDirection: "row", alignItems: "center", width: "100%", maxWidth: 260 }}>
      {steps.map((step, index) => (
        <View key={step.id} style={{ flexDirection: "row", alignItems: "center", flex: index > 0 ? 1 : undefined }}>
          {index > 0 && <View style={{ height: 1.5, flex: 1, backgroundColor: isPast(steps[index - 1]?.status) ? c.live : c.lineStrong }} />}
          <Bead status={step.status} moving={moving} />
        </View>
      ))}
    </View>
  );
}

export function PlanList({ steps, moving }: { steps: StepView[]; moving: boolean }) {
  const c = useColors();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View>
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        return (
          <View key={step.id} style={{ flexDirection: "row", gap: 12, paddingBottom: last ? 0 : 16 }}>
            {!last && <View style={{ position: "absolute", left: BEAD / 2 - 0.75, top: 18, bottom: -3, width: 1.5, backgroundColor: isPast(step.status) ? c.live : c.lineStrong }} />}
            <View style={{ paddingTop: 3 }}><Bead status={step.status} moving={moving} /></View>
            <View style={{ flex: 1 }}>
              <Txt size={14} accessibilityLabel={`${step.title} (${t(`step_${step.status}`)})`} weight={step.status === "active" ? "medium" : "regular"} tone={step.status === "pending" || step.status === "skipped" ? "muted" : "ink"}>{step.title}</Txt>
              {step.status === "active" && step.detail ? <Txt size={13} tone="faint">{step.detail}</Txt> : null}
              {step.findings ? (
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === step.id }} onPress={() => setOpen(open === step.id ? null : step.id)} hitSlop={6} style={{ marginTop: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}><Icon name={open === step.id ? "chevron-down" : "chevron-right"} size={14} tone="faint" /><Txt size={13} tone="faint">{t("findings")}</Txt></View>
                  {open === step.id && <Txt selectable size={13} tone="muted" style={{ marginTop: 3 }}>{step.findings}</Txt>}
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------ controls */

function useControl(run: Pick<RunView, "id">) {
  const t = useT();
  const [asked, setAsked] = useState<"pause" | "resume" | "cancel" | null>(null);
  const control = async (action: "pause" | "resume" | "cancel", model?: string) => {
    setAsked(action);
    try {
      seedRun(await api<RunView>(`/api/runs/${run.id}`, { method: "POST", body: { action, model } }));
      if (action === "resume") followRun(run.id);
    } catch (error) {
      notify(messageOf(t, error));
    } finally {
      if (action === "resume") setAsked(null);
      // Pausing and stopping take effect at the next safe moment, which the live connection reports.
      else setTimeout(() => setAsked(null), 4_000);
    }
  };
  return { asked, control };
}

export function RunButtons({ run }: { run: RunView }) {
  const t = useT();
  const { asked, control } = useControl(run);
  const stop = async () => {
    if (run.steps.length > 0 && !(await confirm({ title: t("stopTitle"), detail: t("stopDetail"), confirm: t("stop"), danger: true }))) return;
    await control("cancel");
  };
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Button small title={t("pause")} icon="pause" busy={asked === "pause"} disabled={asked !== null} onPress={() => control("pause")} />
      <Button small title={t("stop")} icon="square" busy={asked === "cancel"} disabled={asked === "cancel"} onPress={stop} />
    </View>
  );
}

/* ----------------------------------------------------------- approvals */

export function ApprovalCard({ approval }: { approval: ApprovalView }) {
  const c = useColors();
  const t = useT();
  const format = useFormat();
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const decide = async (decision: "approve" | "deny") => {
    setBusy(decision);
    try {
      const { run } = await api<{ run: RunView }>(`/api/approvals/${approval.id}`, { method: "POST", body: { decision } });
      seedRun(run);
    } catch (error) {
      notify(messageOf(t, error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={{ borderWidth: 1, borderColor: c.live, backgroundColor: c.liveSoft, borderRadius: 12, padding: 15 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}><Icon name="shield" size={15} tone="liveInk" /><Txt size={13} weight="medium" tone="liveInk">{t("approvalTitle")}</Txt></View>
      <Txt weight="medium" style={{ marginTop: 5 }}>{approval.title}</Txt>
      {approval.reason ? <Txt size={14} tone="muted">{approval.reason}</Txt> : null}
      {approval.details.length > 0 && (
        <View style={{ marginTop: 10, gap: 7 }}>
          {approval.details.map((detail) => (
            <View key={detail.label}>
              <Txt size={12.5} tone="muted">{detail.label}</Txt>
              <ScrollView nestedScrollEnabled style={{ maxHeight: 150, flexGrow: 0 }}><Txt selectable size={14}>{detail.value}</Txt></ScrollView>
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9, marginTop: 14 }}>
        <Button small look="primary" title={t("allowOnce")} busy={busy === "approve"} disabled={busy !== null} onPress={() => decide("approve")} />
        <Button small title={t("dontAllow")} busy={busy === "deny"} disabled={busy !== null} onPress={() => decide("deny")} />
      </View>
      <Txt size={12} tone="muted" style={{ marginTop: 9 }}>{t("approvalUntil", { time: format.full(approval.expiresAt) })}</Txt>
    </View>
  );
}

/* ------------------------------------------------------------- sources */

export function SourceList({ sources }: { sources: Source[] }) {
  const c = useColors();
  const t = useT();
  return (
    <View>
      {sources.map((source) => {
        const url = safeUrl(source.url);
        return (
          <Pressable key={source.id} disabled={!url} accessibilityRole={url ? "link" : undefined} onPress={() => url && openLink(url, t)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 9, paddingHorizontal: 6, paddingVertical: 7, backgroundColor: pressed ? c.raise : "transparent" })}>
            <Txt size={12} tone="faint" style={{ minWidth: 18, textAlign: "right" }}>{source.id}</Txt>
            <View style={{ flex: 1 }}>
              <Txt size={13.5} numberOfLines={2}>{source.title}</Txt>
              <Txt size={12} tone="faint" numberOfLines={1}>{url ? hostOf(url) : source.location}</Txt>
            </View>
            <Icon name={source.kind === "file" ? "file-text" : source.kind === "github" ? "github" : "external-link"} size={14} tone="faint" />
          </Pressable>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------- the state of one run */

export function RunCard({ run }: { run: RunView }) {
  const t = useT();
  const router = useRouter();
  const { asked, control } = useControl(run);
  const active = isActive(run);
  const inspect = () => router.push({ pathname: "/run/[id]", params: { id: run.id } });
  const isTask = run.steps.length > 0 || run.mode === "task";
  return (
    <View style={{ gap: 12 }}>
      {isTask ? <TaskLine run={run} active={active} onInspect={inspect} /> : <ChatLine run={run} active={active} onInspect={inspect} />}
      {run.approvals.filter((approval) => approval.status === "pending").map((approval) => <ApprovalCard key={approval.id} approval={approval} />)}
      {run.status === "paused" && <Notice title={t("statusPaused")} action={<Button small look="primary" icon="play" title={t("continue")} busy={asked === "resume"} onPress={() => control("resume")} />}>{t("pausedDetail")}</Notice>}
      {(run.status === "failed" || run.status === "waiting_quota") && <Trouble run={run} busy={asked === "resume"} onContinue={(model) => control("resume", model)} />}
      {run.status === "cancelled" && <Txt size={14} tone="faint">{t("cancelledDetail")}</Txt>}
    </View>
  );
}

function TaskLine({ run, active, onInspect }: { run: RunView; active: boolean; onInspect(): void }) {
  const c = useColors();
  const t = useT();
  const elapsed = useElapsed(run);
  const current = run.steps.findIndex((step) => step.status === "active");
  const step = run.steps[current];
  const tool = run.tools.findLast((call) => call.status === "running");
  if (run.status === "completed") {
    return (
      <Pressable accessibilityRole="button" onPress={onInspect} hitSlop={6} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4 }}>
        <View style={{ width: 112 }}><BeadString steps={run.steps} moving={false} /></View>
        <Txt size={13} tone="faint">{t("taskDone", { steps: run.steps.length, tools: run.toolCalls, time: duration(run.activeMs) })}</Txt>
        <Txt size={13} tone="faint" style={{ textDecorationLine: "underline" }}>{t("details")}</Txt>
      </Pressable>
    );
  }
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 15 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
        <View style={{ flex: 1 }}>
          {run.steps.length > 0 ? <BeadString steps={run.steps} moving={active} /> : <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}><Spinner /><Txt size={14} tone="muted" style={{ flex: 1 }}>{t("planning")}</Txt></View>}
        </View>
        <Txt size={13} tone="faint">{duration(elapsed)}</Txt>
        <IconButton icon="sidebar" label={t("inspector")} onPress={onInspect} size={18} style={{ margin: -10 }} />
      </View>
      {run.steps.length > 0 && (
        <View style={{ marginTop: 13, gap: 12 }}>
          <View accessibilityLiveRegion="polite">
            <Txt size={13} tone="faint">{step ? t("stepOf", { step: current + 1, total: run.steps.length }) : t(STATUS_TEXT[run.status])}</Txt>
            <Txt weight="medium">{step?.title ?? t("writingAnswer")}</Txt>
            <Txt size={13} tone="muted" numberOfLines={1}>{active ? (tool ? toolTitle(t, tool) : t("thinking")) : t(STATUS_TEXT[run.status])}</Txt>
          </View>
          {active && <RunButtons run={run} />}
        </View>
      )}
    </View>
  );
}

/** Quick answers get one quiet line instead of a card. */
function ChatLine({ run, active, onInspect }: { run: RunView; active: boolean; onInspect(): void }) {
  const t = useT();
  const tool = run.tools.findLast((call) => call.status === "running");
  if (active) {
    if (run.draft) return null;
    return <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 9 }}><Spinner /><Txt size={14} tone="muted">{tool ? toolTitle(t, tool) : t("thinking")}</Txt></View>;
  }
  const names = [...new Set(run.tools.filter((call) => call.status === "done").map((call) => toolTitle(t, call)))];
  if (!names.length) return null;
  return <Pressable accessibilityRole="button" onPress={onInspect} hitSlop={6}><Txt size={13} tone="faint" style={{ textDecorationLine: "underline" }}>{names.slice(0, 3).join(" · ")}{names.length > 3 ? ` +${names.length - 3}` : ""}</Txt></Pressable>;
}

/** Something stopped the work. Progress is kept, so the user can carry on, also with another model. */
function Trouble({ run, busy, onContinue }: { run: RunView; busy: boolean; onContinue(model: string): void }) {
  const t = useT();
  const format = useFormat();
  const quota = run.status === "waiting_quota";
  const [model, setModel] = useState(run.modelPreference);
  const [choosing, setChoosing] = useState(false);
  const { data } = useLoad<{ providers: ProviderView[] }>("/api/providers");
  const models = (data?.providers ?? []).filter((provider) => provider.connected && provider.enabled).flatMap((provider) => provider.models.filter((entry) => entry.availability === "available").map((entry) => ({ ...entry, provider: provider.name })));
  const label = models.find((entry) => entry.ref === model)?.label ?? t("modelAuto");
  const choose = (ref: string) => {
    setModel(ref);
    setChoosing(false);
  };
  return (
    <Notice
      tone={quota ? "live" : "bad"}
      title={run.error?.message ?? t("statusFailed")}
      action={<>
        <Button small look="primary" icon="play" title={t("continue")} busy={busy} onPress={() => onContinue(model)} />
        <Button small icon="cpu" title={label} onPress={() => setChoosing(true)} style={{ maxWidth: 220 }} />
      </>}
    >
      <Txt size={14} tone="muted">{t(quota ? "quotaDetail" : "failedDetail")}{run.error?.retryAt ? ` ${t("resetsAt", { time: format.full(run.error.retryAt) })}` : ""}</Txt>
      <Sheet open={choosing} title={t("chooseModel")} onClose={() => setChoosing(false)}>
        <Option title={t("modelAuto")} detail={t("modelAutoDetail")} selected={model === "auto"} onPress={() => choose("auto")} />
        {models.map((entry) => <Option key={entry.ref} title={entry.label} detail={entry.provider} selected={model === entry.ref} onPress={() => choose(entry.ref)} />)}
      </Sheet>
    </Notice>
  );
}
