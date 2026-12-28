"use client";

import { useState } from "react";
import { toast } from "sonner";
import { messageOf } from "@/client/api";
import { useApp } from "@/client/app-context";
import { ModelPicker } from "@/components/chat/model-picker";
import { Button, Field, Input, Select, SettingRow, Textarea } from "@/components/ui";
import { LOCALES } from "@/i18n";
import type { Locale, Theme, UserSettings } from "@/shared/types";

const zones = (): string[] => {
  const known = Intl.supportedValuesOf("timeZone");
  return known.includes("Asia/Kolkata") ? known : ["Asia/Kolkata", ...known];
};

export function GeneralSettings() {
  const { t, user, settings, saveSettings, rename } = useApp();
  const [name, setName] = useState(user.name);
  const [instructions, setInstructions] = useState(settings.customInstructions);
  const [timezones] = useState(zones);
  const saveName = async () => {
    try {
      await rename(name.trim());
      toast.success(t("saved"));
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <div className="space-y-8">
      <div className="divide-y border-y">
        <SettingRow title={t("language")}><Select aria-label={t("language")} value={settings.locale} onChange={(event) => saveSettings({ locale: event.target.value as Locale })} className="w-56">{LOCALES.map((locale) => <option key={locale.id} value={locale.id}>{locale.name}</option>)}</Select></SettingRow>
        <SettingRow title={t("replyLanguage")} detail={t("replyLanguageDetail")}>
          <Select aria-label={t("replyLanguage")} value={settings.replyLanguage} onChange={(event) => saveSettings({ replyLanguage: event.target.value as UserSettings["replyLanguage"] })} className="w-56">
            <option value="auto">{t("sameAsMine")}</option>
            {LOCALES.map((locale) => <option key={locale.id} value={locale.id}>{locale.name}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("theme")}>
          <Select aria-label={t("theme")} value={settings.theme} onChange={(event) => saveSettings({ theme: event.target.value as Theme })} className="w-56">
            <option value="system">{t("themeSystem")}</option><option value="light">{t("themeLight")}</option><option value="dark">{t("themeDark")}</option>
          </Select>
        </SettingRow>
        <SettingRow title={t("timezone")} detail={t("timezoneDetail")}><Select aria-label={t("timezone")} value={settings.timezone} onChange={(event) => saveSettings({ timezone: event.target.value })} className="w-56">{[...new Set([settings.timezone, ...timezones])].map((zone) => <option key={zone}>{zone}</option>)}</Select></SettingRow>
        <SettingRow title={t("defaultModel")} detail={t("defaultModelDetail")}><ModelPicker value={settings.defaultModel} onChange={(defaultModel) => saveSettings({ defaultModel })} framed /></SettingRow>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1"><Field label={t("yourName")}>{(props) => <Input {...props} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />}</Field></div>
        <Button onClick={saveName} disabled={!name.trim() || name.trim() === user.name}>{t("save")}</Button>
      </div>
      <div className="space-y-3">
        <Field label={t("instructions")} hint={t("instructionsHint")}>{(props) => <Textarea {...props} rows={4} maxLength={2_000} value={instructions} placeholder={t("instructionsPlaceholder")} onChange={(event) => setInstructions(event.target.value)} />}</Field>
        <Button disabled={instructions === settings.customInstructions} onClick={() => saveSettings({ customInstructions: instructions }).then(() => toast.success(t("saved")))}>{t("save")}</Button>
      </div>
    </div>
  );
}
