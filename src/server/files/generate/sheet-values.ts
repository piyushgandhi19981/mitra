import { EXCEL_EPOCH } from "./formula";
import { cleanText } from "./text";
import type { CellValue, ColumnKind } from "./types";

/**
 * Turns what a model wrote into what a spreadsheet should store: "₹1,20,000" in a money column becomes a number,
 * "2026-12-27" in a date column becomes a real date. Anything that is not clearly a number or a date stays text.
 */

/** Brackets or a minus for negatives, an optional currency, digits grouped the Indian or the western way, "%". */
const AMOUNT =
  /^(\()?\s*([-+−])?\s*(?:US\$|[$€£¥₹₩₺₽฿₫₪₦]|[Rr]s\.?|([A-Z]{3}))?\s*([-+−])?\s*(\d{1,3}(?:,\d{2,3})+|\d+)?(\.\d+)?\s*(%)?\s*(\))?$/;
/** Excel keeps 15 digits. Longer numbers, such as card numbers, would silently change. */
const MAX_DIGITS = 15;
const CURRENCY_CODES = new Set(Intl.supportedValuesOf("currency"));

export function parseAmount(text: string): { value: number; percent: boolean } | null {
  const match = AMOUNT.exec(text.trim());
  if (!match) return null;
  const [, opening, before, code, after, whole = "", fraction = "", percent, closing] = match;
  const digits = `${whole.replaceAll(",", "")}${fraction}`;
  const length = digits.replace(".", "").length;
  if (!length || length > MAX_DIGITS || Boolean(opening) !== Boolean(closing) || (before && after)) return null;
  if (code && !CURRENCY_CODES.has(code)) return null;
  const negative = Boolean(opening) || (before ?? after ?? "+") !== "+";
  const value = Number(percent ? `${digits}e-2` : digits);
  return { value: negative ? -value : value, percent: Boolean(percent) };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Excel wrongly counts 29 February 1900, so earlier dates cannot be stored reliably. */
const FIRST_SERIAL = 61;

/** The Excel serial number of a date, or null. Times keep the clock time that was written, whatever the time zone. */
export function parseDate(text: string): number | null {
  const iso = ISO_DATE.exec(text.trim());
  if (iso) {
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = iso.slice(1).map((part) => Number(part ?? 0));
    return toSerial(year, month, day, (hour * 3600 + minute * 60 + second) / 86_400);
  }
  const named = /^(\d{1,2})[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4})$/i.exec(text.trim());
  if (named) return toSerial(Number(named[3]), monthNumber(named[2]!), Number(named[1]));
  const american = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(text.trim());
  return american ? toSerial(Number(american[3]), monthNumber(american[1]!), Number(american[2])) : null;
}

const monthNumber = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function toSerial(year: number, month: number, day: number, time = 0): number | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists = year >= 1900 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && time < 1;
  const serial = (date.getTime() - EXCEL_EPOCH) / 86_400_000 + time;
  return exists && serial >= FIRST_SERIAL ? serial : null;
}

const PLACEHOLDER = /^(?:n\/?a|nil|none|tbd|[-–—]+)$/i;

export const isNumeric = (kind: ColumnKind): boolean => kind !== "text" && kind !== "date";

/**
 * The kind of a column that does not state one. Text that merely looks like a number is left alone, because
 * phone numbers and postcodes must keep their leading zeros.
 */
export function inferKind(values: CellValue[]): ColumnKind {
  const filled = values.filter((value) => value !== null && value !== "" && !(typeof value === "string" && PLACEHOLDER.test(value.trim())));
  if (!filled.length) return "text";
  if (filled.every((value) => typeof value === "number")) return filled.every(Number.isInteger) ? "integer" : "number";
  return filled.every((value) => typeof value === "string" && ISO_DATE.test(value.trim())) ? "date" : "text";
}

export function toCell(value: CellValue | undefined, kind: ColumnKind): CellValue {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  const text = cleanText(value).trimEnd();
  if (!text.trim()) return null;
  if (kind === "date") return parseDate(text) ?? text;
  return isNumeric(kind) ? (parseAmount(text)?.value ?? text) : text;
}

/** Currency codes, symbols and spellings people use for them. */
const CURRENCIES: Array<[RegExp, string]> = [
  [/₹|\binr\b|\brs\b\.?|\brupees?\b|रुपये|रुपए|रु\./i, "INR"],
  [/€|\beur\b|\beuros?\b/i, "EUR"],
  [/£|\bgbp\b/i, "GBP"],
  [/\$|\busd\b|\bdollars?\b/i, "USD"],
];

export function findCurrency(text: string | undefined): string {
  const name = (text ?? "").trim();
  if (CURRENCY_CODES.has(name.toUpperCase())) return name.toUpperCase();
  return CURRENCIES.find(([pattern]) => pattern.test(name))?.[1] ?? "";
}
