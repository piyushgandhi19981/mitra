import type PptxGenJS from "pptxgenjs";
import { isNumericColumn, readInline, runsText, type Run } from "./markdown";
import { textWidth } from "./metrics";
import { textHeight, type Part } from "./slide-plan";
import { inches, points, type Area, type SlideText } from "./slide-text";
import { fitTable } from "./table-layout";
import { COLOR } from "./theme";
import type { SlideTable } from "./types";

const SIZES = [16, 14, 12];
/** Inside each cell, in inches. */
const PADDING = { x: 0.14, y: 0.075 };

/** Draws the rows that fit and returns the others for the next slide. */
export function drawTable(slide: PptxGenJS.Slide, part: Extract<Part, { kind: "table" }>, area: Area, text: SlideText): Part[] {
  const { table } = part;
  const { headers, rows } = normalized(table);
  const { widths, size, heights, header } = layOut(headers, rows, area, part.size ? [part.size] : SIZES);
  const count = rowsThatFit(heights, points(area.h) - header);
  const isNumeric = headers.map((_, column) => isNumericColumn(rows, column));
  const cell = (runs: Run[], column: number, isHeader: boolean): PptxGenJS.TableCell => ({
    text: (runs.length ? runs : [{ text: "" }]).map((run) => ({ text: run.text, options: text.look(isHeader ? { ...run, bold: true } : run, size) })),
    options: {
      align: isNumeric[column] ? "right" : "left",
      valign: "top",
      margin: [PADDING.y, PADDING.x, PADDING.y, PADDING.x],
      border: [NONE(), NONE(), { type: "solid", pt: isHeader ? 1.25 : 0.75, color: isHeader ? COLOR.ink : COLOR.line }, NONE()],
      ...(isHeader && { fill: { color: COLOR.wash } }),
    },
  });
  const shown = rows.slice(0, count);
  slide.addTable([headers.map((runs, column) => cell(runs, column, true)), ...shown.map((row) => row.map((runs, column) => cell(runs, column, false)))], {
    x: area.x, y: area.y, w: area.w, colW: widths.map(inches), rowH: [header, ...heights.slice(0, count)].map(inches), objectName: "Table",
  });
  return count < rows.length ? [{ kind: "table", table: { headers: table.headers, rows: table.rows.slice(count) }, size }] : [];
}

const NONE = (): PptxGenJS.BorderProps => ({ type: "none" });

function normalized({ headers = [], rows = [] }: SlideTable): { headers: Run[][]; rows: Run[][][] } {
  const width = Math.max(1, headers.length, ...rows.map((row) => row.length));
  const line = (cells: string[]) => Array.from({ length: width }, (_, column) => readInline(String(cells[column] ?? "")));
  return { headers: line(headers), rows: rows.map(line) };
}

/** Uses the largest type at which the whole table fits, and otherwise the smallest. */
function layOut(headers: Run[][], rows: Run[][][], area: Area, sizes: number[]) {
  const needs = (size: number) =>
    headers.map((name, column) => {
      const cells = [{ text: runsText(name), bold: true }, ...rows.map((row) => ({ text: runsText(row[column] ?? []), bold: false }))];
      const widest = (split: (text: string) => string[]) => Math.max(0, ...cells.flatMap(({ text, bold }) => split(text).map((part) => textWidth(part, bold)))) * size * 1.06;
      const padding = points(2 * PADDING.x);
      return { least: Math.min(points(area.w) / 2, widest((text) => text.split(/\s+/))) + padding, natural: widest((text) => [text]) + padding };
    });
  for (const index of sizes.keys()) {
    const { size, widths } = fitTable(needs, points(area.w), sizes.slice(index));
    const height = (cells: Run[][], bold: boolean) =>
      cells.reduce((most, runs, column) => Math.max(most, textHeight(runsText(runs) || "x", size, widths[column]! - points(2 * PADDING.x), bold)), 0) + points(2 * PADDING.y);
    const layout = { size, widths, header: height(headers, true), heights: rows.map((row) => height(row, false)) };
    const total = layout.header + layout.heights.reduce((sum, each) => sum + each, 0);
    if (total <= points(area.h) || size === sizes.at(-1)) return layout;
  }
  throw new Error("There is always a smallest size.");
}

function rowsThatFit(heights: number[], available: number): number {
  let used = 0;
  let count = 0;
  while (count < heights.length && used + heights[count]! <= available) {
    used += heights[count]!;
    count += 1;
  }
  return Math.min(heights.length, Math.max(1, count));
}
