"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { SWRConfig } from "swr";
import { intlLocale, LOCALE_COOKIE, THEME_COOKIE, translator, type Translate } from "@/i18n";
import type { Locale, Theme, UserSettings, UserView } from "@/shared/types";
import { api, messageOf } from "./api";

interface AppState {
  user: UserView;
  settings: UserSettings;
  locale: Locale;
  t: Translate;
  saveSettings(patch: Partial<UserSettings>): Promise<void>;
  rename(name: string): Promise<void>;
}

const Context = createContext<AppState | null>(null);

const YEAR = 365 * 86_400;
const remember = (name: string, value: string) => {
  document.cookie = `${name}=${value}; path=/; max-age=${YEAR}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
};

export function applyAppearance(locale: Locale, theme: Theme): void {
  remember(LOCALE_COOKIE, locale);
  remember(THEME_COOKIE, theme);
  document.documentElement.lang = locale === "hi" ? "hi" : "en-IN";
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}

export function AppProvider({ user: initial, children }: { user: UserView; children: React.ReactNode }) {
  const [user, setUser] = useState(initial);
  const { settings } = user;

  const saveSettings = useCallback(async (patch: Partial<UserSettings>) => {
    // Shown at once, and taken back if the server disagrees.
    let previous: UserView | null = null;
    setUser((current) => {
      previous = current;
      return { ...current, settings: { ...current.settings, ...patch } };
    });
    try {
      setUser(await api<UserView>("/api/me", { method: "PATCH", body: { settings: patch } }));
    } catch (error) {
      if (previous) setUser(previous);
      toast.error(messageOf(error));
    }
  }, []);

  const rename = useCallback(async (name: string) => {
    setUser(await api<UserView>("/api/me", { method: "PATCH", body: { name } }));
  }, []);

  useEffect(() => applyAppearance(settings.locale, settings.theme), [settings.locale, settings.theme]);

  const value = useMemo<AppState>(() => ({ user, settings, locale: settings.locale, t: translator(settings.locale), saveSettings, rename }), [user, settings, saveSettings, rename]);
  return (
    <Context value={value}>
      <SWRConfig value={{ fetcher: (path: string) => api(path), dedupingInterval: 2_000, errorRetryCount: 3 }}>{children}</SWRConfig>
    </Context>
  );
}

export function useApp(): AppState {
  const state = useContext(Context);
  if (!state) throw new Error("useApp needs AppProvider");
  return state;
}

export const useT = (): Translate => useApp().t;

/** Dates and numbers in the user's language and time zone. */
export function useFormat() {
  const { locale, settings } = useApp();
  return useMemo(() => {
    const language = intlLocale(locale);
    const zone = { timeZone: settings.timezone };
    const time = new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit", ...zone });
    const day = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", ...zone });
    const full = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", ...zone });
    const key = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...zone });
    const number = new Intl.NumberFormat(language);
    const compact = new Intl.NumberFormat(language === "hi-IN" ? "en-IN" : "en", { notation: "compact", maximumFractionDigits: 1 });
    return {
      time: (value: string | number) => time.format(new Date(value)),
      day: (value: string | number) => day.format(new Date(value)),
      full: (value: string) => full.format(new Date(value)),
      dayKey: (value: string | number) => key.format(new Date(value)),
      /** Time for today, date for everything older. */
      short: (value: string) => (key.format(new Date(value)) === key.format(new Date()) ? time.format(new Date(value)) : day.format(new Date(value))),
      number: (value: number) => number.format(value),
      compact: (value: number) => compact.format(value),
    };
  }, [locale, settings.timezone]);
}

export function duration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
