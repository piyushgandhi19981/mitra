import type { Locale, Theme } from "@/shared/types";
import { TEXT, type TextKey } from "./text";

export type { TextKey } from "./text";
export type Translate = (key: TextKey, values?: Record<string, string | number>) => string;

const COLUMN: Record<Locale, 0 | 1 | 2> = { en: 0, hi: 1, hinglish: 2 };

/** Remembered in cookies so that the very first paint already has the right language and theme. */
export const LOCALE_COOKIE = "mitra_locale";
export const THEME_COOKIE = "mitra_theme";

export const LOCALES: Array<{ id: Locale; name: string }> = [
  { id: "en", name: "English" },
  { id: "hi", name: "हिन्दी" },
  { id: "hinglish", name: "Hinglish" },
];

export const toLocale = (value: string | undefined): Locale => (value === "hi" || value === "hinglish" ? value : "en");
export const toTheme = (value: string | undefined): Theme => (value === "light" || value === "dark" ? value : "system");

export function translator(locale: Locale): Translate {
  return (key, values) => TEXT[key][COLUMN[locale]].replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g, (whole, name: string, one?: string, many?: string) => {
    if (!values || !(name in values)) return whole;
    return one === undefined ? String(values[name]) : String(values[name]) === "1" ? one : many!;
  });
}

/** Indian English keeps the day before the month and groups numbers as lakh and crore. */
export const intlLocale = (locale: Locale): string => (locale === "hi" ? "hi-IN" : "en-IN");
