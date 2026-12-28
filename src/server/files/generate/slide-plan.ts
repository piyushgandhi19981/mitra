import { readInline, runsText, type Run } from "./markdown";
import { countLines } from "./metrics";
import { cleanLine, cleanText } from "./text";
import type { SlideChart, SlideSpec, SlideTable } from "./types";

/** Decides what goes on which slide, and how large text can be there. Nothing in a slide's description is left out. */

export type Part =
  | { kind: "bullets"; items: Run[][]; size?: number }
  | { kind: "columns"; titles: [string, string]; left: Run[][]; right: Run[][] }
  | { kind: "quote"; text: string; by: string }
  | { kind: "number"; value: string; label: string }
  | { kind: "table"; table: SlideTable; size?: number }
  | { kind: "chart"; chart: SlideChart };

/** Parts that belong next to each other share a list. Every list starts a new slide. `size` is set when a part continues. */
export function planSlide(spec: SlideSpec, known: ReadonlySet<number>): Part[][] {
  const lines = (texts: string[] | undefined) => (texts ?? []).map((text) => readInline(text, known)).filter((runs) => runsText(runs).trim());
  const items = lines(spec.bullets);
  const right = lines(spec.bulletsRight);
  const titles = (spec.columnTitles ?? []).map(cleanLine);
  const isColumns = right.length > 0 || (spec.layout === "two_column" && items.length > 0);

  const text: Part[] = isColumns
    ? [{ kind: "columns", titles: [titles[0] ?? "", titles[1] ?? ""], ...(right.length ? { left: items, right } : halves(items)) }]
    : items.length ? [{ kind: "bullets", items }] : [];
  const quote: Part[] = spec.quote && cleanText(spec.quote.text).trim() ? [{ kind: "quote", text: cleanText(spec.quote.text).trim(), by: cleanLine(spec.quote.by) }] : [];
  const number: Part[] = spec.bigNumber && cleanLine(spec.bigNumber.value) ? [{ kind: "number", value: cleanLine(spec.bigNumber.value), label: cleanLine(spec.bigNumber.label) }] : [];
  const chart: Part[] = spec.chart?.series?.length && spec.chart.categories?.length ? [{ kind: "chart", chart: spec.chart }] : [];
  const table: Part[] = spec.table && (spec.table.headers?.length || spec.table.rows?.length) ? [{ kind: "table", table: spec.table }] : [];

  const groups: Part[][] = [quote];
  if (isColumns) groups.push(number, text, chart, table);
  else if (number.length) groups.push([...number, ...text], chart, table);
  else if (chart.length) groups.push([...text, ...chart], table);
  else groups.push([...text, ...table]);
  return groups.filter((group) => group.length);
}

function halves(items: Run[][]): { left: Run[][]; right: Run[][] } {
  const middle = Math.ceil(items.length / 2);
  return { left: items.slice(0, middle), right: items.slice(middle) };
}

/* ----------------------------------------------------------- fitting text */

const DEVANAGARI = /[\u0900-\u097f]/;
/** Fonts on the reader's computer can be a little wider than the ones the estimate knows. */
const SAFETY = 0.95;

export const lineFactor = (text: string): number => (DEVANAGARI.test(text) ? 1.42 : 1.22);

/** Height of a wrapped text. All measures are in points. */
export const textHeight = (text: string, size: number, width: number, bold = false): number =>
  countLines(text, (width * SAFETY) / size, bold) * size * lineFactor(text);

export const itemGap = (size: number): number => size * 0.55;

export function listHeight(items: Run[][], size: number, width: number): number {
  return items.reduce((sum, runs) => sum + textHeight(runsText(runs), size, width, runs.some((run) => run.bold)) + itemGap(size), 0);
}

/** The largest size at which the text fits, or null when even the smallest is too large. */
export const largestFit = (sizes: readonly number[], height: number, measure: (size: number) => number): number | null =>
  sizes.find((size) => measure(size) <= height) ?? null;

/** Splits a list into slides. The slides get equal shares, so the last one is not left with a single line. */
export function splitItems<Item>(items: Item[], height: number, measure: (items: Item[]) => number): Item[][] {
  const pages = Math.max(1, Math.ceil(measure(items) / height));
  const share = Math.max(measure(items) / pages, height * 0.5);
  const result: Item[][] = [];
  let page: Item[] = [];
  for (const item of items) {
    const full = page.length > 0 && (measure([...page, item]) > height || measure(page) >= share);
    if (full) {
      result.push(page);
      page = [];
    }
    page.push(item);
  }
  return page.length ? [...result, page] : result;
}
