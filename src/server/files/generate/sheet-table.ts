import { AppError } from "../../errors";
import { FormulaError, parseFormula, summarize, type AggregateName, type Formula, type FormulaValue } from "./formula";
import { findCurrency, inferKind, parseAmount, toCell } from "./sheet-values";
import { cleanLine, cleanText, isHindi } from "./text";
import type { CellValue, ColumnKind, SheetColumn, SheetSpec } from "./types";

/** The content of one sheet, worked out completely before anything is written. */

type Aggregate = NonNullable<SheetColumn["total"]>;

export interface TableColumn {
  header: string;
  kind: ColumnKind;
  /** ISO 4217 code, or "" when the amounts have no known currency. */
  currency: string;
  /** Percentages come as fractions (0.15) or as points (15). Points are shown as they are, with a "%" added. */
  points: boolean;
  values: FormulaValue[];
  formula?: Formula;
  /** Some rows cannot be calculated, for example because they divide by zero. They stay empty. */
  guarded?: boolean;
  total?: Aggregate;
}

export interface Table {
  columns: TableColumn[];
  rowCount: number;
  summaries: Summary[];
}

/** A row under the table, such as "Total". */
export interface Summary {
  label: string;
  cells: Array<{ name: string; value: number } | null>;
}

const MAX_ROWS = 200_000;
const MAX_COLUMNS = 1_000;

export function readTable(sheet: SheetSpec): Table {
  const rows = (sheet.rows ?? []).map((row) => (Array.isArray(row) ? row : [row]));
  const columns = readColumns(sheet, rows);
  if (rows.length > MAX_ROWS || columns.length > MAX_COLUMNS) {
    throw new AppError("too_large", `The sheet "${cleanLine(sheet.name)}" has too many rows or columns for one workbook.`, 413);
  }
  addComputed(columns, sheet.computed ?? [], rows.length);
  return { columns, rowCount: rows.length, summaries: summarizeColumns(columns) };
}

/** Finds a column by its header. "Unit price" also finds "Unit Price (₹)" when nothing else matches. */
export function findColumn(columns: TableColumn[], header: string): number {
  const exact = columns.findIndex((column) => sameText(column.header) === sameText(header));
  if (exact >= 0) return exact;
  const similar = columns.flatMap((column, index) => (looseText(column.header) === looseText(header) ? [index] : []));
  return similar.length === 1 ? similar[0]! : -1;
}

const sameText = (text: string) => cleanLine(text).toLowerCase();
const looseText = (text: string) => sameText(text).replace(/\([^)]*\)/g, "").replace(/[^\p{L}\p{M}\p{N}%]/gu, "");

export const listHeaders = (columns: TableColumn[]): string => columns.map((column) => `"${column.header}"`).join(", ");

/* ------------------------------------------------------------ data columns */

function readColumns(sheet: SheetSpec, rows: CellValue[][]): TableColumn[] {
  const declared = sheet.columns ?? [];
  const width = Math.max(declared.length + unexpectedCells(sheet, rows), 1);
  const columns = Array.from({ length: width }, (_, index) => {
    const column = declared[index];
    return readColumn(column ?? { header: "" }, index, rows.map((row) => row[index] ?? null));
  });
  const currency = columns.find((column) => column.kind === "currency" && column.currency)?.currency ?? "";
  for (const column of columns) if (column.kind === "currency") column.currency ||= currency;
  return columns;
}

/** Cells to the right of the declared columns. Models often write out the computed columns too: those are ignored. */
function unexpectedCells(sheet: SheetSpec, rows: CellValue[][]): number {
  const filled = rows.reduce((most, row) => Math.max(most, row.findLastIndex((value) => value !== null && value !== "") + 1), 0);
  const extra = filled - (sheet.columns ?? []).length;
  return extra > (sheet.computed ?? []).length ? extra : 0;
}

function readColumn(column: SheetColumn, index: number, raw: CellValue[]): TableColumn {
  const kind = column.kind ?? inferKind(raw);
  const values = raw.map((value) => toCell(value, kind));
  const header = cleanLine(column.header) || `Column ${index + 1}`;
  const sample = raw.find((value) => typeof value === "string" && parseAmount(value));
  const currency = kind === "currency" ? findCurrency(column.currency) || findCurrency(header) || findCurrency(String(sample ?? "")) : "";
  return { header, kind, currency, points: kind === "percent" && writtenAsPoints(raw), values, total: column.total };
}

/** Bare numbers above 2 in a percent column are already percentages: 18 means 18%, while 0.18 also means 18%. */
function writtenAsPoints(raw: CellValue[]): boolean {
  if (raw.some((value) => typeof value === "string" && parseAmount(value)?.percent)) return false;
  return raw.some((value) => Math.abs(typeof value === "number" ? value : (parseAmount(String(value ?? ""))?.value ?? 0)) > 2);
}

/* -------------------------------------------------------- computed columns */

type Computed = NonNullable<SheetSpec["computed"]>;

function addComputed(columns: TableColumn[], computed: Computed, rowCount: number): void {
  const pending = computed.map((item) => {
    const formula = parseFormula(cleanText(item.formula));
    const header = cleanLine(item.header) || "Result";
    const column: TableColumn = { header, kind: item.kind ?? "number", currency: "", points: false, values: [], formula, total: item.total };
    const existing = columns.findIndex((other) => sameText(other.header) === sameText(header));
    if (existing >= 0) columns[existing] = { ...column, total: item.total ?? columns[existing]!.total };
    else columns.push(column);
    return { item, column: existing >= 0 ? columns[existing]! : column, source: cleanText(item.formula) };
  });
  const ready = new Set(columns.filter((column) => !column.formula));
  while (pending.length) {
    const next = pending.findIndex(({ column, source }) => references(columns, column, source).every((other) => ready.has(other)));
    if (next < 0) throw new AppError("invalid_formula", `The computed columns ${pending.map(({ column }) => `"${column.header}"`).join(", ")} depend on each other.`, 422);
    const [{ item, column, source }] = pending.splice(next, 1) as [(typeof pending)[number]];
    describe(columns, column, item, source);
    calculate(columns, column, rowCount);
    ready.add(column);
  }
}

function references(columns: TableColumn[], column: TableColumn, source: string): TableColumn[] {
  return column.formula!.headers.map((header) => {
    const found = columns[findColumn(columns, header)];
    if (found) return found;
    const message = `The formula "${source}" refers to {${header}}, but this sheet has no such column. Its columns are ${listHeaders(columns)}.`;
    throw new AppError("invalid_formula", message, 422);
  });
}

/** Works out what the result measures when the spec does not say, so money in gives money out. */
function describe(columns: TableColumn[], column: TableColumn, item: Computed[number], source: string): void {
  const used = references(columns, column, source);
  const kindOf = (header: string) => columns[findColumn(columns, header)]!.kind;
  column.kind = item.kind ?? column.formula!.resultKind(kindOf);
  if (column.kind === "currency") {
    column.currency = findCurrency(item.currency) || findCurrency(column.header) || (used.find((other) => other.currency)?.currency ?? "");
  }
  if (column.kind === "percent") {
    const timesHundred = /\*\s*100(?![\d.])|(?<![\d.])100\s*\*/.test(source);
    column.points = timesHundred || (used.length > 0 && used.every((other) => other.points));
  }
}

function calculate(columns: TableColumn[], column: TableColumn, rowCount: number): void {
  const byHeader = new Map(column.formula!.headers.map((header) => [header, columns[findColumn(columns, header)]!.values]));
  const results = Array.from({ length: rowCount }, (_, row) =>
    column.formula!.evaluate({ cell: (header) => byHeader.get(header)![row] ?? null, column: (header) => byHeader.get(header)! }),
  );
  column.guarded = results.some((value) => value instanceof FormulaError);
  // The formula is written as IFERROR(…, ""), and "" is what other formulas then see.
  column.values = column.guarded ? results.map((value) => (value instanceof FormulaError ? "" : value)) : results;
}

/* ------------------------------------------------------------------ totals */

const AGGREGATES: Array<{ total: Aggregate; name: AggregateName; label: string; hindi: string }> = [
  { total: "sum", name: "SUM", label: "Total", hindi: "कुल" },
  { total: "average", name: "AVERAGE", label: "Average", hindi: "औसत" },
  { total: "min", name: "MIN", label: "Minimum", hindi: "न्यूनतम" },
  { total: "max", name: "MAX", label: "Maximum", hindi: "अधिकतम" },
  { total: "count", name: "COUNT", label: "Count", hindi: "संख्या" },
];

/** The words in front of the rows under a table. */
export const SUMMARY_LABELS: ReadonlySet<string> = new Set(AGGREGATES.flatMap(({ label, hindi }) => [label, hindi]));

/** One row for each kind of total, so that every figure has the right label in front of it. */
function summarizeColumns(columns: TableColumn[]): Summary[] {
  const hindi = isHindi(columns.map((column) => column.header).join(" "));
  return AGGREGATES.flatMap(({ total, name, label, hindi: hindiLabel }) => {
    const cells = columns.map((column) => (column.total === total ? summaryCell(column, name) : null));
    return cells.some(Boolean) ? [{ label: hindi ? hindiLabel : label, cells }] : [];
  });
}

function summaryCell(column: TableColumn, name: AggregateName): Summary["cells"][number] {
  const numbers = column.values.some((value) => typeof value === "number");
  if (name === "COUNT" && !numbers) return { name: "COUNTA", value: column.values.filter((value) => value !== null).length };
  const value = numbers ? summarize(name, column.values) : null;
  return typeof value === "number" ? { name, value } : null;
}
