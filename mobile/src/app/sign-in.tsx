import { useRef, useState } from "react";
import { Image, KeyboardAvoidingView, Pressable, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Field, IconButton, Notice, Txt } from "@/components/ui";
import { LANGUAGES, messageOf, useT } from "@/lib/i18n";
import { readAddress } from "@/lib/server-address";
import { setLocale, signIn, useSession } from "@/lib/session";
import { useColors } from "@/lib/theme";

export default function SignIn() {
  const c = useColors();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { lastAddress, locale, notice } = useSession();
  const [address, setAddress] = useState(lastAddress);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const passwordField = useRef<TextInputInstance>(null);
  const checked = readAddress(address);

  const submit = async () => {
    if (busy) return;
    if ("problem" in checked) return setProblem(t(checked.problem));
    if (!email.trim() || !password) return setProblem(t("emailPassword"));
    setBusy(true);
    setProblem(null);
    try {
      await signIn(checked.address, email.trim(), password);
    } catch (error) {
      setProblem(messageOf(t, error));
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, paddingHorizontal: 22, width: "100%", maxWidth: 480, alignSelf: "center", gap: 14 }}>
        <Image source={require("../../assets/splash.png")} accessibilityIgnoresInvertColors style={{ width: 52, height: 52 }} />
        <View>
          <Txt accessibilityRole="header" size={24} weight="semibold">{t("connectTitle")}</Txt>
          <Txt tone="muted" size={14.5}>{t("connectDetail")}</Txt>
        </View>
        {(problem ?? notice) && <Notice tone={problem ? "bad" : "neutral"}>{problem ?? t(notice!)}</Notice>}
        <Labelled label={t("address")}>
          <Field label={t("address")} value={address} onChangeText={setAddress} placeholder="my-mitra.vercel.app" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" returnKeyType="next" />
          {"address" in checked && !checked.encrypted && <Txt size={13} tone="muted">{t("localWarning")}</Txt>}
        </Labelled>
        <Labelled label={t("email")}>
          <Field label={t("email")} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" inputMode="email" returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
        </Labelled>
        <Labelled label={t("password")}>
          <View style={{ justifyContent: "center" }}>
            <Field ref={passwordField} label={t("password")} value={password} onChangeText={setPassword} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} autoComplete="current-password" maxLength={200} returnKeyType="go" onSubmitEditing={submit} style={{ paddingRight: 52 }} />
            <IconButton icon={visible ? "eye-off" : "eye"} label={t(visible ? "hidePassword" : "showPassword")} onPress={() => setVisible(!visible)} style={{ position: "absolute", right: 4 }} />
          </View>
        </Labelled>
        <Button look="primary" title={t("signIn")} busy={busy} onPress={submit} style={{ marginTop: 4 }} />
        <Txt size={13.5} tone="muted">{t("firstAccount")}</Txt>
        <View accessibilityLabel={t("language")} style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6, marginLeft: -10 }}>
          {LANGUAGES.map((entry) => (
            <Pressable key={entry.id} accessibilityRole="button" accessibilityState={{ selected: entry.id === locale }} onPress={() => void setLocale(entry.id)} style={{ paddingHorizontal: 10, minHeight: 40, justifyContent: "center" }}>
              <Txt size={14} tone={entry.id === locale ? "ink" : "faint"} weight={entry.id === locale ? "medium" : "regular"} style={entry.id === locale && { textDecorationLine: "underline" }}>{entry.name}</Txt>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const Labelled = ({ label, children }: { label: string; children: React.ReactNode }) => <View style={{ gap: 5 }}><Txt size={14} weight="medium">{label}</Txt>{children}</View>;
