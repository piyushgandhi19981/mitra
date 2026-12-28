import type { FormulaValue } from "./formula";
import type { TableColumn } from "./sheet-table";

/** How the values of a column look: Excel number format codes, and the same thing as text to measure widths with. */
export interface ColumnFormat {
  /** Excel number format code. "" means Excel's own "General". */
  code: string;
  /** Codes for negative numbers from the largest amounts to the smallest, when `code` cannot show them. */
  negative: Array<{ upTo: number; code: string }>;
  toText(value: number): string;
}

const simple = (code: string, toText: (value: number) => string): ColumnFormat => ({ code, negative: [], toText });

/** Leaves the width of a bracket free on the right, so figures do not touch the next column. */
const PAD = "_)";

export function columnFormat(column: TableColumn, indian: boolean): ColumnFormat {
  const numbers = numbersIn(column.values);
  switch (column.kind) {
    case "date":
      return dateFormat(numbers);
    case "percent":
      return percentFormat(percentDecimals(numbers, column.points), column.points, PAD);
    case "currency":
      return amountFormat({ decimals: moneyDecimals(numbers, column.currency), indian: column.currency === "INR", prefix: currencyPrefix(column.currency), pad: PAD });
    case "number":
    case "integer":
      if (isLabel(column, numbers)) return simple(`0${PAD}`, String);
      return amountFormat({ decimals: decimalsOf(numbers, largest(numbers) < 1 ? 4 : 2), indian, prefix: "", pad: PAD });
    default:
      return simple("", (value) => String(Number(value.toPrecision(11))));
  }
}

/** Averages and counts can need other decimals than the figures above them. */
export function summaryFormat(column: TableColumn, name: string, value: number, indian: boolean): ColumnFormat {
  if (name === "COUNT" || name === "COUNTA") return amountFormat({ decimals: 0, indian, prefix: "", pad: PAD });
  return columnFormat({ ...column, values: [...column.values, value] }, indian);
}

/**
 * Charts have little room, so they drop the decimals of large figures. Labels keep more than the axis, whose marks
 * are round numbers anyway.
 */
export function chartFormat(column: TableColumn, indian: boolean, place: "label" | "axis"): ColumnFormat {
  const numbers = numbersIn(column.values);
  const limit = place === "axis" ? 10 : 1_000;
  const fewer = (decimals: number, size: number) => (size >= limit ? 0 : decimals);
  if (column.kind === "percent") {
    const size = largest(numbers) * (column.points ? 1 : 100);
    return percentFormat(fewer(percentDecimals(numbers, column.points), size), column.points, "");
  }
  const money = column.kind === "currency";
  const needed = money ? moneyDecimals(numbers, column.currency) : decimalsOf(numbers, 2);
  const grouping = money ? column.currency === "INR" : indian;
  const format = amountFormat({ decimals: fewer(needed, largest(numbers)), indian: grouping, prefix: money ? currencyPrefix(column.currency) : "", pad: "" });
  const lowest = numbers.reduce((least, value) => Math.min(least, value), 0);
  return grouping && lowest < 0 ? { ...format, code: signedCode(format, numbers, lowest) } : format;
}

/** A chart has one format for all its labels, so negative figures take the place of the crore section. */
function signedCode(format: ColumnFormat, numbers: number[], lowest: number): string {
  const [, lakh, small] = format.code.split(";");
  const mixed = numbers.some((value) => value < 0 && value > -100_000);
  const negative = codeFor(mixed ? -1 : lowest, format)!;
  return numbers.some((value) => value >= 10_000_000) ? codeFor(-1, format)! : `${lakh};[<0]${negative.split(";")[1]};${small}`;
}

const numbersIn = (values: FormulaValue[]) => values.filter((value) => typeof value === "number");

const largest = (numbers: number[]): number => numbers.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

/** The fewest decimals that show every value, up to `most`. */
function decimalsOf(numbers: number[], most: number): number {
  for (let digits = 0; digits < most; digits += 1) {
    if (numbers.every((value) => Math.abs(value - Number(value.toFixed(digits))) <= 1e-9 * Math.max(1, Math.abs(value)))) return digits;
  }
  return most;
}

function percentDecimals(numbers: number[], points: boolean): number {
  const shown = points ? numbers : numbers.map((value) => value * 100);
  return decimalsOf(shown, largest(shown) < 10 ? 2 : 1);
}

/** Money is shown either without decimals or with all of them: ₹12.50, never ₹12.5. */
function moneyDecimals(numbers: number[], currency: string): number {
  if (!decimalsOf(numbers, 2)) return 0;
  if (!currency) return 2;
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

function currencyPrefix(currency: string): string {
  if (!currency) return "";
  const parts = new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(1);
  const symbol = parts.find((part) => part.type === "currency")?.value ?? currency;
  return /\p{L}$/u.test(symbol) ? `${symbol} ` : symbol;
}

function amountFormat({ decimals, indian, prefix, pad }: { decimals: number; indian: boolean; prefix: string; pad: string }): ColumnFormat {
  const quoted = prefix ? `"${prefix.replaceAll('"', "")}"` : "";
  const end = (decimals ? `.${"0".repeat(decimals)}` : "") + pad;
  const signed = (digits: string) => `${quoted}${digits}${end};-${quoted}${digits}${end}`;
  const text = new Intl.NumberFormat(indian ? "en-IN" : "en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const toText = (value: number) => `${value < 0 ? "-" : ""}${prefix}${text.format(Math.abs(value))}`;
  if (!indian) return simple(signed("#,##0"), toText);
  // Excel has no setting for lakh and crore grouping. Conditions on the size of the number do it, but a format has
  // room for two conditions only, and programs then drop the minus of negative numbers. Those get their own codes.
  const crore = String.raw`##\,##\,##\,##0`;
  const lakh = String.raw`##\,##\,##0`;
  return {
    code: `[>=10000000]${quoted}${crore}${end};[>=100000]${quoted}${lakh}${end};${quoted}##,##0${end}`,
    negative: [
      { upTo: -10_000_000, code: signed(crore) },
      { upTo: -100_000, code: signed(lakh) },
      { upTo: 0, code: signed("#,##0") },
    ],
    toText,
  };
}

function percentFormat(decimals: number, points: boolean, pad: string): ColumnFormat {
  const code = `0${decimals ? `.${"0".repeat(decimals)}` : ""}${points ? '"%"' : "%"}${pad}`;
  return simple(code, (value) => `${(points ? value : value * 100).toFixed(decimals)}%`);
}

function dateFormat(numbers: number[]): ColumnFormat {
  if (numbers.length && numbers.every(isYear)) return simple("0", String);
  return numbers.some((value) => value % 1 !== 0) ? simple("dd mmm yyyy hh:mm", () => "27 Dec 2026 10:30") : simple("dd mmm yyyy", () => "27 Dec 2026");
}

const isYear = (value: number) => Number.isInteger(value) && value >= 1900 && value <= 2100;

const YEAR = /\b(?:year|yr|fy|since|founded|established)\b|साल|वर्ष/i;
const IDENTIFIER =
  /^(?:#|id|sl?\.?\s?no\.?|sr\.?\s?no\.?|s\.?\s?n\.?|क्र\.?.*)$|\b(?:id|code|pin|pincode|zip|phone|mobile|contact|aadhaar|isbn|sku|hsn)$|\b(?:invoice|order|account|roll|serial|ref|registration)\s*(?:no\.?|number|#)$/i;

/** Years, phone numbers and other labels made of digits must not get thousands separators. */
const isLabel = (column: TableColumn, numbers: number[]): boolean =>
  numbers.every(Number.isInteger) && (IDENTIFIER.test(column.header) || (YEAR.test(column.header) && numbers.every(isYear)));

/** The code for one cell. */
export function codeFor(value: FormulaValue, format: ColumnFormat): string | undefined {
  if (typeof value !== "number") return undefined;
  const negative = value < 0 ? format.negative.find(({ upTo }) => value <= upTo) : undefined;
  return (negative?.code ?? format.code) || undefined;
}

export function valueText(value: FormulaValue, format: ColumnFormat): string {
  if (typeof value === "number") return format.toText(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "string" ? value : "";
}
