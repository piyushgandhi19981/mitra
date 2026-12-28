import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import type { ConversationView, FileView, MessageView, RunMode } from "@shared/types";
import { api } from "@/lib/api";
import { fileSize, messageOf, useT } from "@/lib/i18n";
import type { TextKey } from "@/lib/text";
import { FONT, useColors } from "@/lib/theme";
import { pickFiles, uploadFile, type PickedFile } from "@/lib/transfer";
import { MAX_FILES, MAX_UPLOAD_BYTES } from "@/lib/upload-parts";
import { notify } from "./feedback";
import { fileIcon } from "./files";
import { Icon, IconButton, Option, Sheet, Spinner, Txt, type IconName } from "./ui";

const MODES: Array<{ id: RunMode; icon: IconName; title: TextKey; detail: TextKey }> = [
  { id: "auto", icon: "zap", title: "modeAuto", detail: "modeAutoDetail" },
  { id: "chat", icon: "message-circle", title: "modeChat", detail: "modeChatDetail" },
  { id: "task", icon: "list", title: "modeTask", detail: "modeTaskDetail" },
];

interface Attachment {
  key: string;
  name: string;
  size: number;
  progress: number;
  file: FileView | null;
  stop: AbortController;
}

export interface Started {
  conversation: ConversationView;
  message: MessageView;
  runId: string;
}

export function Composer({ conversationId, busy, onStarted }: { conversationId?: string; /** Mitra is still working on the last message. */ busy: boolean; onStarted(started: Started): void }) {
  const c = useColors();
  const t = useT();
  const [text, setText] = useState("");
  const [mode, setMode] = useState<RunMode>("auto");
  const [choosing, setChoosing] = useState(false);
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const open = useRef(attachments);
  useEffect(() => void (open.current = attachments), [attachments]);
  useEffect(() => () => open.current.forEach((entry) => entry.stop.abort()), []);

  const upload = async (picked: PickedFile) => {
    const entry: Attachment = { key: `${Date.now()}-${Math.random()}`, name: picked.name, size: picked.size, progress: 0, file: null, stop: new AbortController() };
    const change = (patch: Partial<Attachment>) => setAttachments((list) => list.map((item) => (item.key === entry.key ? { ...item, ...patch } : item)));
    setAttachments((list) => [...list, entry]);
    try {
      change({ file: await uploadFile(picked, (progress) => change({ progress }), entry.stop.signal), progress: 1 });
    } catch (error) {
      setAttachments((list) => list.filter((item) => item.key !== entry.key));
      if (!entry.stop.signal.aborted) notify(`${picked.name}: ${messageOf(t, error)}`);
    }
  };

  const attach = async () => {
    try {
      const picked = await pickFiles();
      if (attachments.length + picked.length > MAX_FILES) notify(t("tooManyFiles"));
      for (const file of picked.slice(0, MAX_FILES - attachments.length)) {
        if (file.size > MAX_UPLOAD_BYTES) notify(t("fileTooLarge", { name: file.name }));
        else if (file.size === 0) notify(t("fileEmpty", { name: file.name }));
        else void upload(file);
      }
    } catch (error) {
      notify(messageOf(t, error));
    }
  };

  const remove = (entry: Attachment) => {
    entry.stop.abort();
    setAttachments((list) => list.filter((item) => item.key !== entry.key));
  };

  const ready = text.trim().length > 0 && !busy && !sending;
  const send = async () => {
    if (!ready) return;
    if (attachments.some((entry) => !entry.file)) return notify(t("waitForUpload"));
    setSending(true);
    try {
      const started = await api<Started>("/api/chat", { method: "POST", body: { conversationId, message: text.trim(), fileIds: attachments.map((entry) => entry.file!.id), mode, model: "auto" } });
      setText("");
      setAttachments([]);
      onStarted(started);
    } catch (error) {
      notify(messageOf(t, error));
    } finally {
      setSending(false);
    }
  };

  const chosen = MODES.find((entry) => entry.id === mode)!;
  return (
    <View style={{ borderWidth: 1, borderColor: c.lineStrong, borderRadius: 16, backgroundColor: c.canvas, padding: 6 }}>
      {attachments.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, padding: 4 }}>
          {attachments.map((entry) => (
            <View key={entry.key} style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.raise, borderRadius: 10, paddingLeft: 10, maxWidth: 230 }}>
              {entry.file ? <Icon name={fileIcon(entry.name)} size={15} /> : <Spinner />}
              <View style={{ flexShrink: 1 }}>
                <Txt size={13} numberOfLines={1}>{entry.name}</Txt>
                <Txt size={11} tone="faint" numberOfLines={1}>{entry.file ? (entry.file.readable ? fileSize(entry.size) : t("noTextInside")) : `${Math.round(entry.progress * 100)} %`}</Txt>
              </View>
              <IconButton icon="x" size={15} label={t("removeFile", { name: entry.name })} onPress={() => remove(entry)} style={{ width: 36 }} />
            </View>
          ))}
        </ScrollView>
      )}
      <TextInput
        accessibilityLabel={t("composerLabel")}
        placeholder={t(busy ? "composerBusy" : conversationId ? "composerFollowUp" : "composerNew")}
        placeholderTextColor={c.faint}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={20_000}
        style={[{ minHeight: 44, maxHeight: 150, paddingHorizontal: 9, paddingTop: 9, paddingBottom: 9, fontSize: 16, fontFamily: FONT.regular, color: c.ink, textAlignVertical: "top" }, Platform.OS === "web" && ({ outlineStyle: "none" } as object)]}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <IconButton icon="paperclip" size={19} label={t("attach")} disabled={attachments.length >= MAX_FILES} onPress={attach} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${t("chooseMode")}: ${t(chosen.title)}`} onPress={() => setChoosing(true)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 10, borderRadius: 10, backgroundColor: pressed ? c.raise : "transparent" })}>
          <Icon name={chosen.icon} size={15} />
          <Txt size={14} tone="muted">{t(chosen.title)}</Txt>
          <Icon name="chevron-down" size={14} tone="faint" />
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel={t("send")} accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={send} hitSlop={4} style={{ width: 40, height: 40, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: ready || sending ? c.ink : c.raise }}>
          {sending ? <Spinner /> : <Icon name="arrow-up" size={19} tone={ready ? "canvas" : "faint"} />}
        </Pressable>
      </View>
      <Sheet open={choosing} title={t("chooseMode")} onClose={() => setChoosing(false)}>
        {MODES.map((entry) => <Option key={entry.id} icon={entry.icon} title={t(entry.title)} detail={t(entry.detail)} selected={entry.id === mode} onPress={() => (setMode(entry.id), setChoosing(false))} />)}
      </Sheet>
    </View>
  );
}
