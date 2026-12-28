import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { FONT, useColors } from "@/lib/theme";

const tabIcon = (name: IconName) => ({ focused }: { focused: boolean }) => <Icon name={name} size={21} tone={focused ? "ink" : "faint"} />;

export default function TabLayout() {
  const c = useColors();
  const t = useT();
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: c.ink, tabBarInactiveTintColor: c.faint, tabBarStyle: { backgroundColor: c.canvas, borderTopColor: c.line, height: 60 + bottom, paddingTop: 4 }, tabBarLabelStyle: { fontFamily: FONT.medium, fontSize: 11.5, lineHeight: 16 } }}>
      <Tabs.Screen name="index" options={{ title: t("chats"), tabBarIcon: tabIcon("message-circle") }} />
      <Tabs.Screen name="tasks" options={{ title: t("tasks"), tabBarIcon: tabIcon("check-circle") }} />
      <Tabs.Screen name="files" options={{ title: t("files"), tabBarIcon: tabIcon("folder") }} />
      <Tabs.Screen name="settings" options={{ title: t("settings"), tabBarIcon: tabIcon("settings") }} />
    </Tabs>
  );
}
