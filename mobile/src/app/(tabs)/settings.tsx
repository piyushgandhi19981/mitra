import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { Locale } from "@shared/types";
import { confirm, notify } from "@/components/feedback";
import { Button, Header, Option, Txt } from "@/components/ui";
import { LANGUAGES, messageOf, useT } from "@/lib/i18n";
import { openLink } from "@/lib/links";
import { setLocale, signOut, useSession } from "@/lib/session";
import { useColors } from "@/lib/theme";
import { version } from "../../../package.json";

export default function Settings() {
  const t = useT();
  const { account, locale } = useSession();
  const [leaving, setLeaving] = useState(false);
  const choose = (next: Locale) => setLocale(next).catch((error: unknown) => notify(messageOf(t, error)));
  const leave = async () => {
    if (!(await confirm({ title: t("signOutTitle"), detail: t("signOutDetail"), confirm: t("signOut") }))) return;
    setLeaving(true);
    await signOut();
  };
  if (!account) return null;
  return (
    <View style={{ flex: 1 }}>
      <Header title={t("settings")} />
      <ScrollView contentContainerStyle={{ padding: 14, gap: 22, width: "100%", maxWidth: 720, alignSelf: "center" }}>
        <Group title={t("language")}>{LANGUAGES.map((entry) => <Option key={entry.id} title={entry.name} selected={entry.id === locale} onPress={() => choose(entry.id)} />)}</Group>
        <Group title={t("theme")}><Txt size={14} tone="muted" style={{ padding: 11 }}>{t("themeFollows")}</Txt></Group>
        <Group title={t("account")}>
          <View style={{ padding: 11 }}>
            <Txt weight="medium">{account.name}</Txt>
            <Txt size={14} tone="muted">{account.email}</Txt>
            <Txt size={14} tone="muted">{account.address}</Txt>
          </View>
          <Option icon="external-link" title={t("website")} detail={t("websiteDetail")} onPress={() => openLink(account.address, t)} />
        </Group>
        <Button icon="log-out" title={t("signOut")} busy={leaving} onPress={leave} />
        <Txt size={12.5} tone="faint" style={{ textAlign: "center" }}>{t("version", { version })}</Txt>
      </ScrollView>
    </View>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: 7 }}>
      <Txt size={13} weight="semibold" tone="muted" style={{ paddingHorizontal: 4 }}>{title}</Txt>
      <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 14, padding: 4 }}>{children}</View>
    </View>
  );
}
