import { AppError } from "../../errors";
import { contentTypesXml, corePropertiesXml, escapeAttribute, escapeXml, relationshipsXml, themeXml, XML_HEADER, zipParts } from "./ooxml";
import { chartXml, drawingXml, type SheetChart } from "./sheet-chart";
import { chartFormat, valueText } from "./sheet-format";
import { StyleSheet } from "./sheet-styles";
import { findColumn, listHeaders, readTable, type TableColumn } from "./sheet-table";
import { columnName, layOutSheet, SharedStrings, SheetWriter, tableWidth, worksheetXml, type SheetContent, type SheetLayout } from "./sheet-xml";
import { cleanLine } from "./text";
import type { ChartSpec, SpreadsheetSpec } from "./types";

/**
 * Builds an Excel workbook from scratch. All text goes into the shared string table, never into formulas, and the
 * only formulas in the file are the ones that formula.ts and the totals produce from a fixed list of functions.
 */
export async function buildSpreadsheet(spec: SpreadsheetSpec): Promise<Buffer> {
  const sheets = spec.sheets?.length ? spec.sheets : [{ name: "Sheet1", columns: [], rows: [] }];
  const names = sheetNames(sheets.map((sheet) => sheet.name));
  const styles = new StyleSheet();
  const strings = new SharedStrings();
  const parts: Record<string, string> = {};
  const types: Record<string, string> = {};
  const add = (path: string, type: string, xml: string) => {
    parts[path] = xml;
    types[path] = type;
  };

  const layouts = sheets.map((sheet, index) => {
    const layout = layOutSheet(readTable(sheet), cleanLine(sheet.title), sheet.notes ?? "");
    const content = new SheetWriter(layout, styles, strings).write();
    const place = sheet.chart && layout.table.rowCount ? placeChart(sheet.chart, layout, content) : null;
    const landscape = place?.landscape ?? tableWidth(layout) > PORTRAIT.width;
    if (sheet.chart && place) addChart(add, parts, index + 1, readChart(sheet.chart, layout, names[index]!, place), place);
    add(`xl/worksheets/sheet${index + 1}.xml`, MAIN("worksheet"), worksheetXml(layout, content, { active: index === 0, drawing: Boolean(place), landscape }));
    return layout;
  });

  add("xl/workbook.xml", MAIN("sheet.main"), workbookXml(names, layouts));
  add("xl/styles.xml", MAIN("styles"), styles.toXml());
  add("xl/sharedStrings.xml", MAIN("sharedStrings"), strings.toXml());
  add("xl/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml", themeXml());
  add("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml", corePropertiesXml({ title: cleanLine(spec.title), creator: "Mitra" }));
  add("docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml", APP_XML);
  parts["xl/_rels/workbook.xml.rels"] = relationshipsXml([
    ...names.map((_, index) => ({ id: `rId${index + 1}`, type: "worksheet", target: `worksheets/sheet${index + 1}.xml` })),
    { id: `rId${names.length + 1}`, type: "styles", target: "styles.xml" },
    { id: `rId${names.length + 2}`, type: "sharedStrings", target: "sharedStrings.xml" },
    { id: `rId${names.length + 3}`, type: "theme", target: "theme/theme1.xml" },
  ]);
  parts["_rels/.rels"] = relationshipsXml([
    { id: "rId1", type: "officeDocument", target: "xl/workbook.xml" },
    { id: "rId2", type: "metadata/core-properties", target: "docProps/core.xml" },
    { id: "rId3", type: "extended-properties", target: "docProps/app.xml" },
  ]);
  parts["[Content_Types].xml"] = contentTypesXml(types);
  return zipParts(parts);
}

const MAIN = (name: string) => `application/vnd.openxmlformats-officedocument.spreadsheetml.${name}+xml`;

const APP_XML =
  `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` + "<Application>Microsoft Excel</Application></Properties>";

/* ---------------------------------------------------------------- workbook */

function workbookXml(names: string[], layouts: SheetLayout[]): string {
  const sheets = names.map((name, index) => `<sheet name="${escapeAttribute(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`);
  const defined = layouts.flatMap(({ headerRow, lastRow, widths }, index) => {
    const area = `${quoteSheet(names[index]!)}!$A$${headerRow}:$${columnName(widths.length - 1)}$${lastRow}`;
    const titles = `${quoteSheet(names[index]!)}!$${headerRow}:$${headerRow}`;
    return [
      `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${escapeXml(area)}</definedName>`,
      `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${escapeXml(titles)}</definedName>`,
    ];
  });
  return (
    `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/>' +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews><sheets>${sheets.join("")}</sheets>` +
    `<definedNames>${defined.join("")}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
  );
}

const MAX_NAME = 31;

/** Excel refuses names that are empty, longer than 31 characters, repeated, or that contain [ ] : * ? / \. */
export function sheetNames(wanted: string[]): string[] {
  const used = new Set(["history"]);
  return wanted.map((name, index) => {
    const base = cleanLine(name).replaceAll("[", "(").replaceAll("]", ")").replace(/[/\\]/g, "-").replace(/[:*?]/g, " ").replace(/\s+/g, " ");
    const usable = base.replace(/^[\s']+|[\s']+$/g, "") || `Sheet${index + 1}`;
    let candidate = shorten(usable, MAX_NAME);
    for (let copy = 2; used.has(candidate.toLowerCase()); copy += 1) {
      const suffix = ` (${copy})`;
      candidate = shorten(usable, MAX_NAME - suffix.length) + suffix;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Cuts between whole characters, so an emoji or a Hindi syllable is never torn apart. */
function shorten(text: string, length: number): string {
  let result = "";
  for (const { segment } of new Intl.Segmenter("hi", { granularity: "grapheme" }).segment(text)) {
    if (result.length + segment.length > length) break;
    result += segment;
  }
  return result.replace(/[\s']+$/, "");
}

const quoteSheet = (name: string) => `'${name.replaceAll("'", "''")}'`;

/* ------------------------------------------------------------------- chart */

/** The part of an A4 page inside the margins, in pixels. */
const PORTRAIT = { width: 698, height: 1007 };
const LANDSCAPE = { width: 1026, height: 678 };
const CHART_HEIGHT = 360;

interface ChartPlace {
  /** Counted from 0. */
  column: number;
  row: number;
  offset: number;
  width: number;
  height: number;
  landscape: boolean;
}

/** Charts stand next to a narrow or long table and under a wide, short one, if possible on the same printed page. */
function placeChart(spec: ChartSpec, layout: SheetLayout, content: SheetContent): ChartPlace {
  const width = tableWidth(layout);
  const rows = layout.table.rowCount;
  const size = spec.type === "pie" ? { width: 520, height: 340 } : { width: 640, height: spec.type === "bar" && rows > 12 ? Math.min(900, 120 + rows * 22) : CHART_HEIGHT };
  if (width <= 820 || rows > 25) {
    return { ...size, column: layout.widths.length, row: layout.headerRow - 1, offset: 28, landscape: width + size.width > PORTRAIT.width };
  }
  const place = { ...size, width: spec.type === "pie" ? size.width : Math.min(960, width), column: 0, row: content.nextRow, offset: 0 };
  const used = content.height * (96 / 72) + 40;
  const room = LANDSCAPE.height * Math.max(1, width / LANDSCAPE.width) * 0.95 - used;
  if (room >= 240) return { ...place, height: Math.min(size.height, room), landscape: true };
  const fitsPortrait = (used + size.height) * (PORTRAIT.width / width) <= PORTRAIT.height * 0.95;
  return { ...place, landscape: !fitsPortrait };
}

function readChart(spec: ChartSpec, layout: SheetLayout, sheetName: string, size: { width: number; height: number }): SheetChart {
  const { table, formats, headerRow, firstRow, lastRow, indian } = layout;
  const locate = (header: string): number => {
    const index = findColumn(table.columns, header);
    if (index >= 0) return index;
    throw invalidChart(`the sheet has no column "${header}". Its columns are ${listHeaders(table.columns)}.`);
  };
  const category = locate(spec.category);
  const plotted = (spec.series ?? []).map(locate);
  if (!plotted.length) throw invalidChart("it names no columns to plot.");
  const range = (column: number) => `${quoteSheet(sheetName)}!$${columnName(column)}$${firstRow}:$${columnName(column)}$${lastRow}`;
  const labels = table.columns[category]!;
  const numeric = labels.values.every((value) => typeof value === "number");
  const first = table.columns[plotted[0]!]!;
  return {
    type: spec.type,
    title: cleanLine(spec.title),
    categories: {
      range: range(category),
      texts: labels.values.map((value) => valueText(value, formats[category]!)),
      values: numeric ? numbersOf(labels) : null,
      code: numeric ? formats[category]!.code : "",
    },
    series: plotted.map((index) => {
      const column = table.columns[index]!;
      if (!column.values.some((value) => typeof value === "number")) throw invalidChart(`the column "${column.header}" contains no numbers.`);
      const nameCell = `${quoteSheet(sheetName)}!$${columnName(index)}$${headerRow}`;
      return { nameCell, name: column.header, range: range(index), values: numbersOf(column), code: formats[index]!.code };
    }),
    label: chartFormat(first, indian, "label"),
    axis: chartFormat(first, indian, "axis"),
    ...size,
  };
}

const invalidChart = (reason: string) => new AppError("invalid_chart", `The chart cannot be drawn: ${reason}`, 422);

const numbersOf = (column: TableColumn) => column.values.map((value) => (typeof value === "number" ? value : null));

function addChart(
  add: (path: string, type: string, xml: string) => void,
  parts: Record<string, string>,
  number: number,
  chart: SheetChart,
  place: ChartPlace,
): void {
  const description = `${chart.type} chart: ${chart.title || chart.series.map((series) => series.name).join(", ")}`;
  add(`xl/charts/chart${number}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml", chartXml(chart));
  add(`xl/drawings/drawing${number}.xml`, "application/vnd.openxmlformats-officedocument.drawing+xml", drawingXml({ ...place, description }));
  parts[`xl/drawings/_rels/drawing${number}.xml.rels`] = relationshipsXml([{ id: "rId1", type: "chart", target: `../charts/chart${number}.xml` }]);
  parts[`xl/worksheets/_rels/sheet${number}.xml.rels`] = relationshipsXml([{ id: "rId1", type: "drawing", target: `../drawings/drawing${number}.xml` }]);
}
