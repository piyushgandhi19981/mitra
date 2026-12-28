import { useRouter } from "expo-router";
import { useCallback } from "react";
import { Image, Pressable, View } from "react-native";
import type { ConversationView } from "@shared/types";
import { List } from "@/components/list";
import { STATUS_TEXT } from "@/components/run";
import { Button, Header, Icon, IconButton, Txt } from "@/components/ui";
import { useFormat, useT } from "@/lib/i18n";
import { useRunEnd } from "@/lib/live-runs";
import { useLoad } from "@/lib/load";
import { useColors } from "@/lib/theme";

export default function Chats() {
  const t = useT();
  const router = useRouter();
  const chats = useLoad<{ conversations: ConversationView[] }>("/api/conversations");
  const { reload } = chats;
  useRunEnd(useCallback(() => void reload(), [reload]));
  const start = () => router.push({ pathname: "/chat/[id]", params: { id: "new" } });
  return (
    <View style={{ flex: 1 }}>
      <Header title="Mitra"><IconButton icon="edit" label={t("newChat")} tone="ink" onPress={start} /></Header>
      <List
        source={chats}
        items={chats.data?.conversations ?? []}
        renderItem={(chat) => <Row chat={chat} onPress={() => router.push({ pathname: "/chat/[id]", params: { id: chat.id } })} />}
        empty={
          <View style={{ alignItems: "center", paddingTop: 72, paddingHorizontal: 24, gap: 8 }}>
            <Image source={require("../../../assets/splash.png")} accessibilityIgnoresInvertColors style={{ width: 60, height: 60, marginBottom: 8 }} />
            <Txt weight="medium" size={17} style={{ textAlign: "center" }}>{t("noChats")}</Txt>
            <Txt size={14} tone="muted" style={{ textAlign: "center" }}>{t("noChatsDetail")}</Txt>
            <Button look="primary" icon="edit" title={t("newChat")} onPress={start} style={{ marginTop: 14 }} />
          </View>
        }
      />
    </View>
  );
}

function Row({ chat, onPress }: { chat: ConversationView; onPress(): void }) {
  const c = useColors();
  const t = useT();
  const format = useFormat();
  const status = chat.runStatus;
  const working = status === "queued" || status === "running" || status === "waiting_approval";
  const trouble = status === "failed" || status === "waiting_quota";
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: pressed ? c.raise : c.side })}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {chat.pinned && <Icon name="bookmark" size={13} tone="faint" />}
          <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{chat.title}</Txt>
        </View>
        {status && status !== "completed" && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: working ? c.live : trouble ? c.bad : c.lineStrong }} />
            <Txt size={13} tone={working ? "liveInk" : trouble ? "bad" : "faint"}>{t(STATUS_TEXT[status])}</Txt>
          </View>
        )}
      </View>
      <Txt size={12.5} tone="faint">{format.short(chat.updatedAt)}</Txt>
    </Pressable>
  );
}
