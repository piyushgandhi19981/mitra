import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular";
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium";
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold";
import { useFonts } from "expo-font";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Feedback } from "@/components/feedback";
import { loadSession, useSession } from "@/lib/session";
import { useColors } from "@/lib/theme";

void SplashScreen.preventAutoHideAsync();

export default function Layout() {
  const c = useColors();
  const dark = useColorScheme() === "dark";
  const { status } = useSession();
  const [fontsLoaded, fontsFailed] = useFonts({ Geist_400Regular, Geist_500Medium, Geist_600SemiBold });
  const ready = (fontsLoaded || fontsFailed !== null) && status !== "loading";

  useEffect(() => void loadSession(), []);
  useEffect(() => void SystemUI.setBackgroundColorAsync(c.canvas), [c]);
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  if (!ready) return null;
  const base = dark ? DarkTheme : DefaultTheme;
  return (
    <SafeAreaProvider>
      <ThemeProvider value={{ ...base, colors: { ...base.colors, background: c.canvas, card: c.canvas, text: c.ink, border: c.line, primary: c.ink } }}>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.canvas } }}>
          <Stack.Protected guard={status === "in"}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="chat/[id]" />
            <Stack.Screen name="run/[id]" options={{ presentation: "modal" }} />
          </Stack.Protected>
          <Stack.Protected guard={status !== "in"}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
        </Stack>
        <Feedback />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
