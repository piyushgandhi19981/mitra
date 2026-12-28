import type { FormulaValue } from "./formula";
import { countLines, textWidth } from "./metrics";
import { escapeXml, XML_HEADER } from "./ooxml";
import { codeFor, columnFormat, summaryFormat, valueText, type ColumnFormat } from "./sheet-format";
import type { CellStyle, StyleSheet } from "./sheet-styles";
import { findColumn, type Table, type TableColumn } from "./sheet-table";
import { isNumeric } from "./sheet-values";
import { cleanText } from "./text";
import { FOOTER_NOTE } from "./theme";

/** Lays out one worksheet and writes its XML: title, header, rows, totals and notes, from top to bottom. */

export interface SheetLayout {
  table: Table;
  title: string;
  notes: string[];
  formats: ColumnFormat[];
  indian: boolean;
  /** Column widths in Excel's unit, the width of a digit. */
  widths: number[];
  wraps: boolean[];
  /** Row numbers as Excel counts them, from 1. There is always at least one data row, so ranges are never empty. */
  headerRow: number;
  firstRow: number;
  lastRow: number;
}

/** Every text of the workbook is stored once and cells refer to it by number. */
export class SharedStrings {
  private readonly texts = new Map<string, number>();
  private uses = 0;

  id(text: string): number {
    this.uses += 1;
    const existing = this.texts.get(text);
    if (existing !== undefined) return existing;
    this.texts.set(text, this.texts.size);
    return this.texts.size - 1;
  }

  toXml(): string {
    const items = [...this.texts.keys()].map((text) => `<si><t${/^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : ""}>${escapeCellText(text)}</t></si>`);
    return (
      `${XML_HEADER}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `count="${this.uses}" uniqueCount="${this.texts.size}">${items.join("")}</sst>`
    );
  }
}

const MAX_CELL_TEXT = 32_767;

/** Excel reads "_x000A_" as an escaped character, so text that happens to look like that needs escaping itself. */
const escapeCellText = (text: string) => escapeXml(text.replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_"));

export function columnName(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

/* ------------------------------------------------------------------ layout */

const BODY_SIZE = 11;
/** One digit of 11 point Calibri at 100 % zoom, in pixels. Excel measures columns with it. */
const DIGIT = 7;
const PIXELS_PER_EM = (BODY_SIZE * 96) / 72;
/** Room for the indent on both sides, and for the filter button in the header. */
const CELL_PADDING = 24;
const FILTER_BUTTON = 16;
const MIN_WIDTH = 10;
/** Longer texts wrap, except when they would only just miss the limit. */
const WRAP_WIDTH = 46;
const MAX_WIDTH = 56;
/** Measuring more rows than this would not change the result noticeably. */
const MEASURED_ROWS = 1_000;

const widthInPixels = (width: number): number => Math.round(width * DIGIT) + 5;
export const tableWidth = (layout: SheetLayout): number => layout.widths.reduce((total, width) => total + widthInPixels(width), 0);
const widthFor = (em: number, padding: number) => (em * PIXELS_PER_EM + padding - 5) / DIGIT;
/** One pixel more than there is, so that rounding never wraps a text that was measured to fit. */
const emInside = (width: number, padding: number) => Math.max(1, (widthInPixels(width) - padding + 1) / PIXELS_PER_EM);

export function layOutSheet(table: Table, title: string, notes: string): SheetLayout {
  const indian = table.columns.some((column) => column.currency === "INR");
  const formats = table.columns.map((column) => columnFormat(column, indian));
  const measured = table.columns.map((column, index) => measureColumn(table, column, index, formats[index]!, indian));
  const headerRow = title ? 3 : 1;
  return {
    table,
    title,
    notes: cleanText(notes).split("\n").map((line) => line.trim().replace(/^[-*]\s+/, "• ")).filter(Boolean),
    formats,
    indian,
    widths: measured.map(({ width }) => width),
    wraps: measured.map(({ wrap }) => wrap),
    headerRow,
    firstRow: headerRow + 1,
    lastRow: headerRow + Math.max(1, table.rowCount),
  };
}

function measureColumn(table: Table, column: TableColumn, index: number, format: ColumnFormat, indian: boolean) {
  const texts = column.values.slice(0, MEASURED_ROWS).flatMap((value) => valueText(value, format).split("\n"));
  const totals = table.summaries.flatMap(({ label, cells }) => {
    const cell = cells[index];
    return cell ? [summaryFormat(column, cell.name, cell.value, indian).toText(cell.value)] : index === 0 ? [label] : [];
  });
  const natural = widthFor(Math.max(0, ...texts.map((text) => textWidth(text)), ...totals.map((text) => textWidth(text, true))), CELL_PADDING);
  // Long headers may take two lines, but a single word is never split.
  const words = Math.max(0, ...column.header.split(/\s+/).map((word) => textWidth(word, true)));
  const header = widthFor(Math.max(words, Math.min(textWidth(column.header, true), Math.max(9, textWidth(column.header, true) * 0.6))), CELL_PADDING + FILTER_BUTTON);
  const long = natural > MAX_WIDTH;
  const width = Math.max(MIN_WIDTH, header, long ? WRAP_WIDTH : natural);
  const lines = texts.length > Math.min(MEASURED_ROWS, column.values.length);
  return { width: Math.round(Math.min(MAX_WIDTH, width) * 100) / 100, wrap: !isNumeric(column.kind) && (long || lines) };
}

/* ----------------------------------------------------------------- writing */

const TITLE_HEIGHT = 30;
const ROW_HEIGHT = 20;
const MAX_ROW_HEIGHT = 409;

/** Devanagari needs taller lines than Latin letters, for the vowel signs above and below. */
const lineHeight = (text: string) => (/[\u0900-\u097f]/.test(text) ? 18 : 15);
const textHeight = (text: string, width: number, bold = false) => countLines(text, width, bold) * lineHeight(text) + 5;
const rowHeight = (heights: number[], least = ROW_HEIGHT) => Math.min(MAX_ROW_HEIGHT, Math.max(least, ...heights));

export class SheetWriter {
  private readonly rows: string[] = [];
  private readonly merges: string[] = [];
  /** Cells that need another number format once they turn negative. */
  private readonly signed = new Map<ColumnFormat["negative"], string[]>();
  private height = 0;

  constructor(
    private readonly layout: SheetLayout,
    private readonly styles: StyleSheet,
    private readonly strings: SharedStrings,
  ) {}

  write(): SheetContent {
    const { title, headerRow, lastRow, table, notes } = this.layout;
    if (title) {
      this.row(1, TITLE_HEIGHT, [this.text(0, 1, title, { font: "title" })]);
      this.row(2, 8, []);
    }
    this.header(headerRow);
    for (let row = 0; row <= lastRow - this.layout.firstRow; row += 1) this.data(row);
    table.summaries.forEach((_, index) => this.summary(index, lastRow + 1 + index));
    const notesRow = lastRow + table.summaries.length + 2;
    notes.forEach((note, index) => this.note(note, notesRow + index));
    const merges = this.merges.map((range) => `<mergeCell ref="${range}"/>`);
    return {
      data: `<sheetData>${this.rows.join("")}</sheetData>`,
      merges: merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : "",
      conditions: this.conditions(),
      nextRow: notes.length ? notesRow + notes.length : notesRow - 1,
      height: this.height + (notes.length ? ROW_HEIGHT : 0),
    };
  }

  private row(number: number, height: number, cells: string[], fixed = true): void {
    this.height += height;
    this.rows.push(`<row r="${number}" ht="${height}"${fixed ? ' customHeight="1"' : ""}>${cells.join("")}</row>`);
  }

  /** Cells keep their minus and their lakh grouping when the reader changes a figure, not just for today's values. */
  private conditions(): string {
    let priority = 0;
    return [...this.signed].map(([codes, ranges]) => {
      const rules = codes.map(({ upTo, code }) => {
        const operator = upTo ? "lessThanOrEqual" : "lessThan";
        const id = this.styles.conditionalId(code);
        return `<cfRule type="cellIs" dxfId="${id}" priority="${(priority += 1)}" stopIfTrue="1" operator="${operator}"><formula>${upTo}</formula></cfRule>`;
      });
      return `<conditionalFormatting sqref="${ranges.join(" ")}">${rules.join("")}</conditionalFormatting>`;
    }).join("");
  }

  private watchSign(format: ColumnFormat, range: string): void {
    if (format.negative.length) this.signed.set(format.negative, [...(this.signed.get(format.negative) ?? []), range]);
  }

  private header(row: number): void {
    const { table, widths } = this.layout;
    const heights = table.columns.map((column, index) => textHeight(column.header, emInside(widths[index]!, CELL_PADDING + FILTER_BUTTON), true));
    const cells = table.columns.map((column, index) => {
      const right = isNumeric(column.kind);
      // A right-aligned header moves further in, or the filter button would cover its last letters.
      return this.text(index, row, column.header, { font: "header", fill: "header", align: right ? "right" : "left", indent: right ? 2 : 1, wrap: true });
    });
    this.row(row, rowHeight(heights, 24), cells);
    this.layout.formats.forEach((format, index) => this.watchSign(format, `${columnName(index)}${this.layout.firstRow}:${columnName(index)}${this.layout.lastRow}`));
  }

  private data(row: number): void {
    const { table, widths, wraps, firstRow } = this.layout;
    const number = firstRow + row;
    const heights = table.columns.map((column, index) => {
      const value = column.values[row];
      return wraps[index] && typeof value === "string" ? textHeight(value, emInside(widths[index]!, CELL_PADDING)) : ROW_HEIGHT;
    });
    const cells = table.columns.map((column, index) => this.dataCell(column, index, row, number));
    // Excel fits the height again when someone edits a wrapped text, unless the height is fixed.
    this.row(number, rowHeight(heights), cells, !wraps.some(Boolean));
  }

  private dataCell(column: TableColumn, index: number, row: number, number: number): string {
    const value = column.values[row] ?? null;
    const format = this.layout.formats[index]!;
    const style: CellStyle = { ...bodyStyle(column, value), wrap: this.layout.wraps[index], format: codeFor(value, format) };
    if (this.layout.table.rowCount === 0 || !column.formula) return this.cell(index, number, value, style);
    return this.cell(index, number, value, style, this.formula(column, number));
  }

  private formula(column: TableColumn, row: number): string {
    const { table, firstRow, lastRow } = this.layout;
    const formula = column.formula!.toExcel((header, wholeColumn) => {
      const name = columnName(findColumn(table.columns, header));
      return wholeColumn ? `${name}$${firstRow}:${name}$${lastRow}` : `${name}${row}`;
    });
    return column.guarded ? `IFERROR(${formula},"")` : formula;
  }

  private summary(position: number, row: number): void {
    const { table, firstRow, lastRow, indian } = this.layout;
    const { label, cells } = table.summaries[position]!;
    const labelAt = cells.findIndex((cell) => !cell);
    const written = table.columns.map((column, index) => {
      const cell = cells[index];
      const name = columnName(index);
      const style: CellStyle = { ...bodyStyle(column, cell?.value ?? null), font: "total", fill: "total", border: position ? "none" : "total" };
      if (!cell) return this.cell(index, row, index === labelAt ? label : null, { ...style, align: "left", indent: 1 });
      const format = summaryFormat(column, cell.name, cell.value, indian);
      this.watchSign(format, `${name}${row}`);
      return this.cell(index, row, cell.value, { ...style, format: codeFor(cell.value, format) }, `${cell.name}(${name}${firstRow}:${name}${lastRow})`);
    });
    this.row(row, 22, written);
  }

  /** Notes run across the whole table. Excel cannot fit the height of merged cells, so it is worked out here. */
  private note(note: string, row: number): void {
    const last = this.layout.widths.length - 1;
    const width = (tableWidth(this.layout) - 12) / (10 * (96 / 72));
    const lines = last > 0 ? countLines(note, Math.max(10, width)) : 1;
    this.row(row, rowHeight([lines * (lineHeight(note) - 1.5) + 4], 0), [this.text(0, row, note, { font: "note", wrap: last > 0, vertical: "top" })]);
    if (last > 0) this.merges.push(`A${row}:${columnName(last)}${row}`);
  }

  private text(column: number, row: number, text: string, style: CellStyle): string {
    return this.cell(column, row, text, style);
  }

  private cell(column: number, row: number, value: FormulaValue, style: CellStyle, formula?: string): string {
    const literal = !formula && typeof value === "string" && /^[=+\-@\t\r|%]/.test(value);
    const start = `<c r="${columnName(column)}${row}" s="${this.styles.id(literal ? { ...style, literal } : style)}"`;
    const written = formula ? `<f>${escapeXml(formula)}</f>` : "";
    if (typeof value === "number") return `${start}>${written}<v>${value}</v></c>`;
    if (typeof value === "boolean") return `${start} t="b">${written}<v>${value ? 1 : 0}</v></c>`;
    if (typeof value !== "string") return formula ? `${start}>${written}</c>` : `${start}/>`;
    if (formula) return `${start} t="str">${written}<v>${escapeCellText(value)}</v></c>`;
    return `${start} t="s"><v>${this.strings.id(clip(value))}</v></c>`;
  }
}

const clip = (text: string) => (text.length <= MAX_CELL_TEXT ? text : `${text.slice(0, MAX_CELL_TEXT - 1).toWellFormed().replace(/\uFFFD$/, "")}…`);

/** The formats of numbers already leave room on the right. Everything else needs an indent. */
function bodyStyle(column: TableColumn, value: FormulaValue): CellStyle {
  const right = isNumeric(column.kind);
  return { border: "row", align: right ? "right" : "left", indent: right && typeof value === "number" ? 0 : 1 };
}

/* --------------------------------------------------------------- worksheet */

export interface SheetContent {
  data: string;
  merges: string;
  conditions: string;
  /** The number of the first empty row under everything. */
  nextRow: number;
  /** Height of everything written, in points. */
  height: number;
}

export function worksheetXml(layout: SheetLayout, content: SheetContent, options: { active: boolean; drawing: boolean; landscape: boolean }): string {
  const { headerRow, firstRow, lastRow, widths } = layout;
  const last = columnName(widths.length - 1);
  const columns = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`);
  // With many columns the first one, usually the name of the row, stays in view as well.
  const pinned = widths.length > 7 && widths[0]! < 40;
  const topLeft = `${pinned ? "B" : "A"}${firstRow}`;
  const pane = pinned ? "bottomRight" : "bottomLeft";
  return (
    `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView showGridLines="0"${options.active ? ' tabSelected="1"' : ""} workbookViewId="0">` +
    `<pane${pinned ? ' xSplit="1"' : ""} ySplit="${headerRow}" topLeftCell="${topLeft}" activePane="${pane}" state="frozen"/>` +
    `<selection pane="${pane}" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/><cols>${columns.join("")}</cols>${content.data}` +
    `<autoFilter ref="A${headerRow}:${last}${lastRow}"/>${content.merges}${content.conditions}` +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    `<pageSetup paperSize="9" orientation="${options.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/>` +
    `<headerFooter><oddFooter>&amp;L&amp;8${FOOTER_NOTE}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>` +
    `${options.drawing ? '<drawing r:id="rId1"/>' : ""}</worksheet>`
  );
}
