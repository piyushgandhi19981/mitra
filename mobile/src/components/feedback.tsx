import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "@/lib/i18n";
import { useColors } from "@/lib/theme";
import { Button, Txt } from "./ui";

interface Question {
  title: string;
  detail: string;
  confirm: string;
  danger?: boolean;
}

interface State {
  message: { text: string; at: number } | null;
  question: (Question & { answer(yes: boolean): void }) | null;
}

let state: State = { message: null, question: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>): void => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Shows a short message for a few seconds. */
export function notify(text: string): void {
  set({ message: { text, at: Date.now() } });
  AccessibilityInfo.announceForAccessibility(text);
}

/** Asks before something that cannot be undone. */
export function confirm(question: Question): Promise<boolean> {
  return new Promise((resolve) => set({ question: { ...question, answer: (yes) => (set({ question: null }), resolve(yes)) } }));
}

/** Shows messages and questions above every screen. */
export function Feedback() {
  const { message, question } = useSyncExternalStore(subscribe, () => state, () => state);
  const c = useColors();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setHidden(message.at), 5_000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <>
      {message && message.at !== hidden && (
        <Pressable onPress={() => setHidden(message.at)} style={{ position: "absolute", top: insets.top + 10, left: 14, right: 14, alignItems: "center" }}>
          <View style={{ backgroundColor: c.ink, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11, maxWidth: 520 }}><Txt size={14} tone="canvas">{message.text}</Txt></View>
        </Pressable>
      )}
      <Modal visible={question !== null} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => question?.answer(false)}>
        <View style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.45)" }}>
          <View accessibilityViewIsModal style={{ backgroundColor: c.canvas, borderRadius: 18, padding: 20, width: "100%", maxWidth: 420, alignSelf: "center" }}>
            <Txt size={17} weight="semibold">{question?.title}</Txt>
            <Txt size={14} tone="muted" style={{ marginTop: 6 }}>{question?.detail}</Txt>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
              <Button small title={t("cancel")} onPress={() => question?.answer(false)} />
              <Button small title={question?.confirm ?? ""} look={question?.danger ? "danger" : "primary"} onPress={() => question?.answer(true)} />
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}
