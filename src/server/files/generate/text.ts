import type { Source } from "@/shared/types";

/** Text handling shared by all generators. Everything that comes in here was written by a model or found on the web. */

/** Characters that XML 1.0 forbids or that are never meant to be seen. Tab and line feed stay. */
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]/g;

export const cleanText = (value: string | null | undefined): string =>
  String(value ?? "")
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(ILLEGAL, "")
    .toWellFormed();

/** The same, on a single line. For titles, names and labels. */
export const cleanLine = (value: string | null | undefined): string => cleanText(value).replace(/\s+/g, " ").trim();

/** Links longer than this are refused by Word and Excel. */
const MAX_URL = 2_000;

/** The address when it is safe to make clickable, otherwise null. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    const allowed = parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
    return allowed && parsed.href.length <= MAX_URL ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Addresses are long and ugly, so people are shown "example.com/report/2026". */
export function displayUrl(href: string, length = 90): string {
  const short = href.replace(/^(https?:\/\/(www\.)?|mailto:)/, "").replace(/\/$/, "");
  return short.length <= length ? short : `${short.slice(0, length - 1)}…`;
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** True when the text is mainly written in Devanagari. Hinglish in Latin letters counts as English here. */
export const isHindi = (text: string): boolean => count(text, /[\u0904-\u0939\u0958-\u0961]/g) > count(text, /[A-Za-z]/g);

/** "2026-12-27" becomes "27 December 2026". Text that is not an ISO date is returned unchanged. */
export function formatDate(value: string, hindi = false): string {
  const text = cleanLine(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return text;
  const date = new Date(text.length === 10 ? `${text}T00:00:00Z` : text);
  if (Number.isNaN(date.getTime())) return text;
  return new Intl.DateTimeFormat(hindi ? "hi-IN" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

/** Words the generators add themselves. Hindi documents keep the English word next to the Hindi one. */
export const labels = (hindi: boolean) =>
  hindi
    ? { sources: "स्रोत (Sources)", notes: "टिप्पणियाँ (Notes)", retrieved: "देखा गया" }
    : { sources: "Sources", notes: "Notes", retrieved: "Retrieved" };

/** One line of the "Sources" section. `id` is the number citations use. */
export interface Reference {
  id: number;
  title: string;
  href: string | null;
  /** Where in the source, and when it was read. */
  detail: string;
}

export function listReferences(sources: Source[] | undefined, hindi = false): Reference[] {
  const references = new Map<number, Reference>();
  for (const source of sources ?? []) {
    if (!Number.isInteger(source.id) || source.id < 0 || references.has(source.id)) continue;
    const href = safeHref(source.url);
    const retrieved = source.retrievedAt ? `${labels(hindi).retrieved} ${formatDate(source.retrievedAt, hindi)}` : "";
    references.set(source.id, {
      id: source.id,
      title: cleanLine(source.title) || (href ? displayUrl(href) : "Untitled source"),
      href,
      detail: [cleanLine(source.location), retrieved].filter(Boolean).join(" · "),
    });
  }
  return [...references.values()].sort((left, right) => left.id - right.id);
}

/** Splits text at citations such as [1], [2, 3] or [4-6]. Numbers without a matching source stay plain text. */
export function splitCitations(text: string, known: ReadonlySet<number>): Array<string | number> {
  if (!known.size || !text.includes("[")) return [text];
  const parts: Array<string | number> = [];
  let last = 0;
  for (const match of text.matchAll(/\[\^?(\d{1,4}(?:\s*[,;–-]\s*\^?\d{1,4})*)\]/g)) {
    const numbers = citationNumbers(match[1]!);
    if (!numbers.length || !numbers.every((number) => known.has(number))) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(...numbers);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function citationNumbers(list: string): number[] {
  const numbers: number[] = [];
  for (const entry of list.replaceAll("^", "").split(/[,;]/)) {
    const [first = NaN, last = first] = entry.split(/[–-]/).map(Number);
    if (last < first || last - first > 20) return [];
    for (let number = first; number <= last; number += 1) numbers.push(number);
  }
  return numbers;
}
