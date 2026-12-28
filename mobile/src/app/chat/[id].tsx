import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, Share, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ConversationDetail, MessageView, RunView } from "@shared/types";
import { Answer } from "@/components/answer";
import { Composer, type Started } from "@/components/composer";
import { FileCard } from "@/components/files";
import { Problem } from "@/components/list";
import { RunCard, SourceList } from "@/components/run";
import { Button, Empty, Header, Icon, IconButton, Spinner, Txt } from "@/components/ui";
import { ApiFailure } from "@/lib/api";
import { duration, useT } from "@/lib/i18n";
import { followRun, isActive, seedRun, useLiveRun, useRunEnd } from "@/lib/live-runs";
import { useLoad } from "@/lib/load";
import { useColors } from "@/lib/theme";

/** Long chats stay quick because only the newest part is drawn at first. */
const PAGE = 12;

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = id === "new" ? undefined : id;
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const chat = useLoad<ConversationDetail>(conversationId ? `/api/conversations/${conversationId}` : null);
  const { data, error, reload, change } = chat;
  const [shown, setShown] = useState(PAGE);
  const scroll = useRef<ScrollViewInstance>(null);
  const atEnd = useRef(true);

  useEffect(() => data?.runs.forEach(seedRun), [data]);
  useRunEnd(useCallback(() => void reload(), [reload]));

  const lastRunId = data?.runs.at(-1)?.id;
  const live = useLiveRun(lastRunId)?.run ?? data?.runs.at(-1);

  const started = ({ conversation, message, runId }: Started) => {
    atEnd.current = true;
    followRun(runId);
    if (!conversationId) return router.replace({ pathname: "/chat/[id]", params: { id: conversation.id } });
    change((current) => ({ ...current, messages: [...current.messages, message] }));
    void reload();
  };

  const questions = data?.messages.filter((message) => message.role === "user") ?? [];
  const gone = error instanceof ApiFailure && error.status === 404;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Header back title={data?.title ?? (conversationId ? "" : t("newChat"))}>
        {conversationId && <IconButton icon="edit" label={t("newChat")} onPress={() => router.replace({ pathname: "/chat/[id]", params: { id: "new" } })} />}
      </Header>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={64}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => void (atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 90)}
        onContentSizeChange={() => atEnd.current && scroll.current?.scrollToEnd({ animated: false })}
        onLayout={() => atEnd.current && scroll.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={{ flexGrow: 1, padding: 16, gap: 28, width: "100%", maxWidth: 760, alignSelf: "center" }}
      >
        {gone ? <Empty icon="message-circle" title={t("chatGone")}>{t("chatGoneDetail")}</Empty> : error ? <Problem error={error} onRetry={() => void reload(true)} /> : null}
        {conversationId && !data && !error && <View style={{ flex: 1, justifyContent: "center" }}><Spinner size="large" /></View>}
        {!conversationId && <View style={{ flex: 1, justifyContent: "center" }}><Empty icon="message-circle" title={t("newChat")}>{t("noChatsDetail")}</Empty></View>}
        {questions.length > shown && <Button small title={t("showEarlier")} onPress={() => (atEnd.current = false, setShown(shown + PAGE))} style={{ alignSelf: "center" }} />}
        {questions.slice(-shown).map((message) => (
          <Exchange key={message.id} question={message} answer={data?.messages.find((entry) => entry.role === "assistant" && entry.runId === message.runId)} loaded={data?.runs.find((run) => run.id === message.runId)} />
        ))}
      </ScrollView>
      {!gone && (
        <View style={{ paddingHorizontal: 10, paddingTop: 6, paddingBottom: keyboard ? 8 : Math.max(insets.bottom, 10), width: "100%", maxWidth: 760, alignSelf: "center" }}>
          <Composer conversationId={conversationId} busy={Boolean(live && isActive(live))} onStarted={started} />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const watch = [Keyboard.addListener("keyboardDidShow", () => setOpen(true)), Keyboard.addListener("keyboardDidHide", () => setOpen(false))];
    return () => watch.forEach((entry) => entry.remove());
  }, []);
  return open;
}

/** One question with the work it caused and the answer. */
function Exchange({ question, answer, loaded }: { question: MessageView; answer?: MessageView; loaded?: RunView }) {
  const c = useColors();
  const live = useLiveRun(question.runId);
  const run = live?.run ?? loaded;
  const final = answer ?? live?.message ?? undefined;
  return (
    <View style={{ gap: 18 }}>
      <View style={{ alignSelf: "flex-end", maxWidth: "88%", gap: 8 }}>
        {question.files.map((file) => <View key={file.id} style={{ width: 290, maxWidth: "100%", alignSelf: "flex-end" }}><FileCard file={file} /></View>)}
        <View style={{ alignSelf: "flex-end", backgroundColor: c.raise, borderRadius: 18, borderBottomRightRadius: 6, paddingHorizontal: 15, paddingVertical: 10 }}><Txt selectable>{question.content}</Txt></View>
      </View>
      {run && <RunCard run={run} />}
      {final ? <Finished message={final} run={run} /> : run?.draft ? <Answer text={run.draft} sources={run.sources} /> : null}
    </View>
  );
}

function Finished({ message, run }: { message: MessageView; run?: RunView }) {
  const c = useColors();
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 14 }}>
      {message.files.map((file) => <FileCard key={file.id} file={file} />)}
      <Answer text={message.content} sources={message.sources} />
      {message.sources.length > 0 && (
        <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, paddingHorizontal: 6 }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: 7, minHeight: 44, paddingHorizontal: 6 }}>
            <Icon name={open ? "chevron-down" : "chevron-right"} size={16} tone="faint" />
            <Txt size={13.5} tone="muted">{t("sourcesCount", { count: message.sources.length })}</Txt>
          </Pressable>
          {open && <View style={{ paddingBottom: 6 }}><SourceList sources={message.sources} /></View>}
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, marginLeft: -10 }}>
        <IconButton icon="share-2" size={16} label={t("shareAnswer")} onPress={() => void Share.share({ message: message.content }).catch(() => undefined)} />
        {run && (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/run/[id]", params: { id: run.id } })} hitSlop={8} style={{ flexShrink: 1 }}>
            <Txt size={12.5} tone="faint" numberOfLines={1}>{[run.model, duration(run.activeMs)].filter(Boolean).join(" · ")}</Txt>
          </Pressable>
        )}
      </View>
    </View>
  );
}
