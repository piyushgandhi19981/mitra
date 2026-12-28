import { useLocalSearchParams } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RunView, ToolCallStatus, ToolCallView } from "@shared/types";
import { FileCard } from "@/components/files";
import { Problem } from "@/components/list";
import { ApprovalCard, PlanList, RunButtons, SourceList, STATUS_TEXT, useElapsed } from "@/components/run";
import { Header, Icon, Spinner, Txt } from "@/components/ui";
import { duration, toolTitle, useFormat, useT } from "@/lib/i18n";
import { isActive, seedRun, useLiveRun } from "@/lib/live-runs";
import { useLoad } from "@/lib/load";
import type { TextKey } from "@/lib/text";
import { FONT, useColors, type Colors } from "@/lib/theme";

/** Everything Mitra did for one request: what it understood, its plan, tools, model, time and cost. */
export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { data, error, reload } = useLoad<RunView>(`/api/runs/${id}`);
  useEffect(() => {
    if (data) seedRun(data);
  }, [data]);
  const run = useLiveRun(id)?.run ?? data;
  return (
    <View style={{ flex: 1 }}>
      <Header close title={t("inspector")} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 24, width: "100%", maxWidth: 720, alignSelf: "center" }}>
        {run ? <Run run={run} /> : error ? <Problem error={error} onRetry={() => void reload(true)} /> : <Spinner size="large" />}
      </ScrollView>
    </View>
  );
}

function Run({ run }: { run: RunView }) {
  const t = useT();
  const active = isActive(run);
  return (
    <>
      {active && <RunButtons run={run} />}
      {run.approvals.filter((approval) => approval.status === "pending").map((approval) => <ApprovalCard key={approval.id} approval={approval} />)}
      <Facts run={run} />
      {run.understanding && (
        <Section title={t("understood")}>
          <Txt size={14}>{run.understanding.objective}</Txt>
          <Points title={t("deliverables")} items={run.understanding.deliverables} />
          <Points title={t("assumptions")} items={run.understanding.assumptions} />
        </Section>
      )}
      {run.steps.length > 0 && <Section title={t("plan")}><PlanList steps={run.steps} moving={active} /></Section>}
      {run.tools.length > 0 && <Section title={t("toolsUsed")} count={run.tools.length}>{run.tools.map((tool) => <Tool key={tool.id} tool={tool} />)}</Section>}
      {run.files.length > 0 && <Section title={t("files")} count={run.files.length}><View style={{ gap: 8 }}>{run.files.map((file) => <FileCard key={file.id} file={file} />)}</View></Section>}
      {run.sources.length > 0 && <Section title={t("sources")} count={run.sources.length}><SourceList sources={run.sources} /></Section>}
    </>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <View>
      <View style={{ flexDirection: "row", gap: 7, marginBottom: 7 }}><Txt accessibilityRole="header" size={14} weight="semibold">{title}</Txt>{count !== undefined && <Txt size={14} tone="faint">{count}</Txt>}</View>
      {children}
    </View>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 9 }}>
      <Txt size={13} tone="faint">{title}</Txt>
      {items.map((item) => <View key={item} style={{ flexDirection: "row", gap: 8 }}><Txt size={13.5} tone="faint">•</Txt><Txt size={13.5} tone="muted" style={{ flex: 1 }}>{item}</Txt></View>)}
    </View>
  );
}

function Facts({ run }: { run: RunView }) {
  const c = useColors();
  const t = useT();
  const format = useFormat();
  const elapsed = useElapsed(run);
  const facts: Array<[string, string]> = [
    [t("model"), run.model ?? t("notYet")],
    [t("workingTime"), duration(elapsed)],
    [t("tokens"), t("tokensInOut", { input: format.compact(run.inputTokens), output: format.compact(run.outputTokens) })],
    [t("aiCalls"), format.number(run.modelCalls)],
    [t("costActual"), "₹0"],
    [t("costList"), run.listCostUsd === null ? t("unknown") : `$${run.listCostUsd < 0.01 ? run.listCostUsd.toFixed(4) : run.listCostUsd.toFixed(2)}`],
  ];
  return (
    <View style={{ gap: 9 }}>
      <Txt size={13} tone="muted">{t(STATUS_TEXT[run.status])}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 13, backgroundColor: c.side, borderRadius: 12, padding: 14 }}>
        {facts.map(([name, value]) => (
          <View key={name} style={{ width: "50%", paddingRight: 10 }}>
            <Txt size={12} tone="faint">{name}</Txt>
            <Txt size={14} weight="medium" numberOfLines={2}>{value}</Txt>
          </View>
        ))}
      </View>
    </View>
  );
}

const TOOL_STATE: Record<ToolCallStatus, { text: TextKey; tone: keyof Colors }> = {
  pending: { text: "toolPending", tone: "lineStrong" }, awaiting_approval: { text: "toolAwaiting", tone: "live" }, running: { text: "toolRunning", tone: "live" },
  done: { text: "toolDone", tone: "good" }, error: { text: "toolError", tone: "bad" }, denied: { text: "toolDenied", tone: "bad" }, interrupted: { text: "toolInterrupted", tone: "bad" },
};

function Tool({ tool }: { tool: ToolCallView }) {
  const c = useColors();
  const t = useT();
  const [open, setOpen] = useState(false);
  const state = TOOL_STATE[tool.status];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${toolTitle(t, tool)} (${t(state.text)})`} disabled={!tool.output} onPress={() => setOpen(!open)} style={{ paddingVertical: 7 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c[state.tone] }} />
        <View style={{ flex: 1 }}>
          <Txt size={14} weight="medium" numberOfLines={1}>{toolTitle(t, tool)}</Txt>
          {tool.summary ? <Txt size={12.5} tone="faint" numberOfLines={2}>{tool.summary}</Txt> : null}
        </View>
        <Txt size={12} tone="faint">{[tool.attempts > 1 ? t("attempts", { count: tool.attempts }) : null, tool.durationMs > 0 ? duration(tool.durationMs) : null].filter(Boolean).join(" · ")}</Txt>
        {tool.output ? <Icon name={open ? "chevron-down" : "chevron-right"} size={15} tone="faint" /> : null}
      </View>
      {open && <ScrollView nestedScrollEnabled style={{ maxHeight: 220, marginTop: 7, borderWidth: 1, borderColor: c.line, borderRadius: 10, backgroundColor: c.side }} contentContainerStyle={{ padding: 10 }}><Txt selectable size={12} style={{ fontFamily: FONT.mono }}>{tool.output}</Txt></ScrollView>}
    </Pressable>
  );
}
