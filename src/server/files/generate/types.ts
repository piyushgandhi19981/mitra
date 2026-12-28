import type { Source } from "@/shared/types";

/** Everything a generator needs. Specs come from a model, so generators must treat them as untrusted text. */

export type CellValue = string | number | boolean | null;

export type ColumnKind = "text" | "number" | "integer" | "currency" | "percent" | "date";

export interface SheetColumn {
  header: string;
  kind?: ColumnKind;
  /** ISO 4217 code for `currency` columns, e.g. "INR". */
  currency?: string;
  /** Adds a live formula under the column. */
  total?: "sum" | "average" | "min" | "max" | "count";
}

export interface ChartSpec {
  type: "bar" | "line" | "pie";
  title: string;
  /** Header of the column holding the category labels. */
  category: string;
  /** Headers of the numeric columns to plot. */
  series: string[];
}

export interface SheetSpec {
  name: string;
  title?: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  /** Extra formula columns, e.g. { header: "Total", formula: "{Price}*{Qty}" }: {Header} refers to the same row. */
  computed?: Array<{ header: string; formula: string; kind?: ColumnKind; currency?: string; total?: SheetColumn["total"] }>;
  chart?: ChartSpec;
  notes?: string;
}

export interface SpreadsheetSpec {
  title: string;
  sheets: SheetSpec[];
}

export interface SlideTable {
  headers: string[];
  rows: string[][];
}

export interface SlideChart {
  type: "bar" | "line" | "pie";
  categories: string[];
  series: Array<{ name: string; values: number[] }>;
}

export interface SlideSpec {
  title: string;
  layout?: "content" | "section" | "two_column" | "quote" | "big_number";
  bullets?: string[];
  /** Second column for `two_column`. */
  bulletsRight?: string[];
  columnTitles?: [string, string];
  quote?: { text: string; by?: string };
  bigNumber?: { value: string; label: string };
  table?: SlideTable;
  chart?: SlideChart;
  notes?: string;
}

export interface PresentationSpec {
  title: string;
  subtitle?: string;
  author?: string;
  slides: SlideSpec[];
  sources?: Source[];
}

export type DocumentFormat = "docx" | "pdf" | "html" | "md";

export interface DocumentSpec {
  title: string;
  subtitle?: string;
  author?: string;
  /** GitHub-flavoured Markdown. Citations look like [1] and match `sources`. */
  markdown: string;
  sources?: Source[];
  /** ISO date shown on the first page. */
  date?: string;
}
