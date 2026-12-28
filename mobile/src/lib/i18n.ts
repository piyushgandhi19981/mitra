import { useMemo } from "react";
import type { Locale } from "@shared/types";
import { ApiFailure } from "./api";
import { useSession } from "./session";
import { TEXT, type TextKey } from "./text";

export const LANGUAGES: Array<{ id: Locale; name: string }> = [
  { id: "en", name: "English" },
  { id: "hi", name: "हिन्दी" },
  { id: "hinglish", name: "Hinglish" },
];

const COLUMN: Record<Locale, 0 | 1 | 2> = { en: 0, hi: 1, hinglish: 2 };
const TAG: Record<Locale, string> = { en: "en-IN", hi: "hi-IN", hinglish: "en-IN" };

export type Translate = (key: TextKey, values?: Record<string, string | number>) => string;

/** Fills in {name} and picks between {count:file|files}. */
export function translate(locale: Locale, key: TextKey, values: Record<string, string | number> = {}): string {
  return TEXT[key][COLUMN[locale]].replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}/g, (_, name: string, one?: string, many?: string) =>
    many === undefined ? String(values[name] ?? "") : values[name] === 1 ? one! : many);
}

export function useT(): Translate {
  const { locale } = useSession();
  return useMemo(() => (key, values) => translate(locale, key, values), [locale]);
}

/** Mitra's own tools have a translated name. Connected ones bring their own. */
export function toolTitle(t: Translate, tool: { name: string; title: string }): string {
  const key = `tool_${tool.name}`;
  return key in TEXT ? t(key as TextKey) : tool.title;
}

export const messageOf = (t: Translate, error: unknown): string => (error instanceof ApiFailure ? (error.text ? t(error.text) : error.message) : t("unexpected"));

export function useFormat() {
  const { locale } = useSession();
  return useMemo(() => {
    const tag = TAG[locale];
    const date = (options: Intl.DateTimeFormatOptions) => {
      const format = new Intl.DateTimeFormat(tag, options);
      return (iso: string) => format.format(new Date(iso));
    };
    const time = date({ hour: "numeric", minute: "2-digit" });
    const day = date({ day: "numeric", month: "short" });
    const full = date({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const number = new Intl.NumberFormat(tag);
    return {
      full,
      /** The time for today, the date for everything else. */
      short: (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? time(iso) : day(iso)),
      number: (value: number) => number.format(value),
      compact: (value: number) => (value < 1_000 ? String(value) : value < 1_000_000 ? `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)}k` : `${(value / 1_000_000).toFixed(1)}M`),
    };
  }, [locale]);
}

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const fileSize = (bytes: number): string => (bytes < 1_000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
