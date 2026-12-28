import { Parser } from "htmlparser2";
import { AppError } from "../../errors";
import type { CellValue } from "../generate/types";
import { readZip } from "./zip";

/**
 * Reads the values of an Excel workbook. Formulas are never evaluated, only their saved results are used,
 * and the XML is read with a streaming parser that has no entity expansion.
 */

export interface WorkbookSheet {
  name: string;
  rows: CellValue[][];
}

export interface WorkbookLimits {
  maxRows?: number;
  maxColumns?: number;
}

const DEFAULT_LIMITS = { maxRows: 200_000, maxColumns: 1_000 };
/** A few bytes can place a cell at XFD1048576, so the space the gaps would take is limited too. */
const MAX_SLOTS = 5_000_000;

const unreadable = (message = "This spreadsheet is damaged and could not be opened.") => new AppError("unreadable_file", message, 422);

export function readWorkbook(bytes: Uint8Array, options: WorkbookLimits = {}): { sheets: WorkbookSheet[]; truncated: boolean } {
  // Password-protected workbooks and the old .xls format share this signature.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw unreadable("This workbook is password-protected or in the old .xls format. Save it as .xlsx without a password and try again.");
  }
  try {
    return readSheets(openPackage(bytes), { ...DEFAULT_LIMITS, ...options });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unreadable();
  }
}

/* ------------------------------------------------------------- the package */

interface Relationship {
  type: string;
  path: string;
}

interface Workbook {
  parts: Map<string, Uint8Array>;
  sheets: Array<{ name: string; path: string }>;
  values: ValueContext;
}

const NEEDED_PART = /\.(xml|rels)$/i;
const IGNORED_PART = /(^|\/)(drawings|charts|chartsheets|theme|media|pivot\w*|externalLinks|customXml|docProps|ctrlProps|persons|threadedComments)\//i;

function openPackage(bytes: Uint8Array): Workbook {
  const parts = new Map<string, Uint8Array>();
  for (const [name, content] of readZip(bytes, (name) => NEEDED_PART.test(name) && !IGNORED_PART.test(name))) {
    parts.set(partKey(name), content);
  }

  const root = readRelationships(parts, "");
  const workbookPath = [...root.values()].find((relation) => relation.type === "officeDocument")?.path ?? "xl/workbook.xml";
  const xml = parts.get(partKey(workbookPath));
  if (!xml) throw unreadable("This file is not an Excel workbook (.xlsx).");

  const relations = readRelationships(parts, workbookPath);
  const part = (type: string) => parts.get(partKey([...relations.values()].find((relation) => relation.type === type)?.path ?? ""));
  const { sheets, date1904 } = readWorkbookPart(xml, relations);
  if (!sheets.length) throw unreadable("This workbook has no sheets that can be read.");
  return {
    parts,
    sheets,
    values: { strings: readSharedStrings(part("sharedStrings")), styles: readStyles(part("styles")), date1904 },
  };
}

const partKey = (name: string) => name.replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();

/** Relationship targets are relative to the folder of the part that owns them, unless they start with "/". */
function resolveTarget(owner: string, target: string): string {
  if (target.startsWith("/")) return target;
  const path = owner.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") path.pop();
    else if (segment !== "." && segment !== "") path.push(segment);
  }
  return path.join("/");
}

function readRelationships(parts: Map<string, Uint8Array>, owner: string): Map<string, Relationship> {
  const segments = owner.split("/");
  const file = segments.pop() ?? "";
  const relations = new Map<string, Relationship>();
  scanXml(parts.get(partKey([...segments, "_rels", `${file}.rels`].join("/"))), {
    open(name, attributes) {
      if (name !== "Relationship" || attributes.TargetMode === "External") return;
      const { Id: id, Type: type, Target: target } = attributes;
      if (id && type && target) relations.set(id, { type: type.slice(type.lastIndexOf("/") + 1), path: resolveTarget(owner, target) });
    },
  });
  return relations;
}

function readWorkbookPart(xml: Uint8Array, relations: Map<string, Relationship>) {
  const sheets: Array<{ name: string; path: string }> = [];
  let date1904 = false;
  scanXml(xml, {
    open(name, attributes) {
      if (name === "workbookPr") date1904 = attributes.date1904 === "1" || attributes.date1904 === "true";
      if (name !== "sheet") return;
      const id = Object.entries(attributes).find(([key]) => key === "id" || key.endsWith(":id"))?.[1];
      const relation = relations.get(id ?? "");
      if (relation?.type === "worksheet") sheets.push({ name: attributes.name || `Sheet${sheets.length + 1}`, path: relation.path });
    },
  });
  return { sheets, date1904 };
}

/* ---------------------------------------------------------------- the cells */

function readSheets(workbook: Workbook, limits: Required<WorkbookLimits>) {
  let slots = MAX_SLOTS;
  let truncated = false;
  const sheets = workbook.sheets.map(({ name, path }) => {
    const grid = new Grid(limits.maxRows, limits.maxColumns, slots);
    readCells(workbook.parts.get(partKey(path)), workbook.values, grid);
    slots -= grid.used;
    truncated ||= grid.truncated;
    return { name, rows: grid.rows };
  });
  return { sheets, truncated };
}

/** Rows that grow as cells arrive. Gaps become null so positions match the sheet. */
class Grid {
  readonly rows: CellValue[][] = [];
  used = 0;
  truncated = false;

  constructor(
    private readonly maxRows: number,
    private readonly maxColumns: number,
    private readonly maxSlots: number,
  ) {}

  set(row: number, column: number, value: CellValue): void {
    const current = this.rows[row];
    const needed = Math.max(0, row + 1 - this.rows.length) + Math.max(0, column + 1 - (current?.length ?? 0));
    if (row >= this.maxRows || column >= this.maxColumns || this.used + needed > this.maxSlots) {
      this.truncated = true;
      return;
    }
    this.used += needed;
    while (this.rows.length <= row) this.rows.push([]);
    const cells = this.rows[row]!;
    while (cells.length < column) cells.push(null);
    cells[column] = value;
  }
}

function readCells(xml: Uint8Array | undefined, context: ValueContext, grid: Grid): void {
  let row = -1;
  let column = -1;
  let type = "n";
  let style = 0;
  let raw = "";
  let reading = false;
  let phonetic = false;
  scanXml(xml, {
    open(name, attributes) {
      if (name === "v" || name === "t") reading = !phonetic;
      else if (name === "rPh") phonetic = true;
      else if (name === "c") {
        column = columnIndex(attributes.r) ?? column + 1;
        type = attributes.t ?? "n";
        style = Number(attributes.s ?? 0);
        raw = "";
      } else if (name === "row") {
        const number = Number(attributes.r);
        row = Number.isInteger(number) && number > 0 ? number - 1 : row + 1;
        column = -1;
      }
    },
    text(data) {
      if (reading) raw += data;
    },
    close(name) {
      if (name === "v" || name === "t") reading = false;
      else if (name === "rPh") phonetic = false;
      else if (name === "c") {
        const value = convert(type, raw, style, context);
        if (value !== null && row >= 0) grid.set(row, column, value);
      }
    },
  });
}

/** "BC12" gives 54. */
function columnIndex(reference: string | undefined): number | null {
  const letters = /^\$?([A-Za-z]{1,3})/.exec(reference ?? "")?.[1];
  if (!letters) return null;
  let index = 0;
  for (const letter of letters.toUpperCase()) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

interface ValueContext {
  strings: string[];
  styles: Array<DateStyle | null>;
  date1904: boolean;
}

function convert(type: string, raw: string, style: number, context: ValueContext): CellValue {
  switch (type) {
    case "s":
      return context.strings[Number(raw)] || null;
    case "str":
    case "inlineStr":
      return unescapeText(raw) || null;
    case "b":
      return raw.trim() === "1" || raw.trim() === "true";
    case "e":
      return raw || null;
    case "d":
      return /^\d{4}-\d{2}-\d{2}T(?!00:00(:00)?)/.test(raw) ? raw.slice(0, 16) : raw.slice(0, 10) || null;
    default:
      return convertNumber(raw, context.styles[style] ?? null, context.date1904);
  }
}

function convertNumber(raw: string, style: DateStyle | null, date1904: boolean): CellValue {
  if (!raw.trim()) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  if (style) return formatSerial(date1904 && style !== "duration" ? value + 1462 : value, style) ?? value;
  // Excel saves 17 digits but only ever shows 15, so 0.28000000000000003 is really 0.28.
  return Number.isInteger(value) ? value : Number(value.toPrecision(15));
}

/* ----------------------------------------------------------------- strings */

function readSharedStrings(xml: Uint8Array | undefined): string[] {
  const strings: string[] = [];
  let current = "";
  let reading = false;
  let phonetic = false;
  scanXml(xml, {
    open(name) {
      if (name === "si") current = "";
      else if (name === "rPh") phonetic = true;
      else if (name === "t") reading = !phonetic;
    },
    text(data) {
      if (reading) current += data;
    },
    close(name) {
      if (name === "t") reading = false;
      else if (name === "rPh") phonetic = false;
      else if (name === "si") strings.push(unescapeText(current));
    },
  });
  return strings;
}

/** Excel writes characters that XML cannot hold as _x000D_. */
const unescapeText = (text: string) =>
  text.includes("_x") ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))).replace(/\r\n?/g, "\n") : text;

/* ------------------------------------------------------------------- dates */

type DateStyle = "date" | "datetime" | "time" | "duration";

const between = (value: number, first: number, last: number) => value >= first && value <= last;

/** Built-in formats that have no code in the file (ECMA-376 part 1, 18.8.30). */
function builtInStyle(id: number): DateStyle | null {
  if (id === 22) return "datetime";
  if (id === 46) return "duration";
  if (between(id, 18, 21) || between(id, 32, 35) || id === 45 || id === 47 || id === 55 || id === 56) return "time";
  if (between(id, 14, 17) || between(id, 27, 31) || id === 36 || between(id, 50, 54) || id === 57 || id === 58) return "date";
  return null;
}

export function dateStyleOf(code: string): DateStyle | null {
  const elapsed = /\[(h+|m+|s+)\]/i.test(code);
  const tokens = code
    .replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]/g, "")
    .split(";")[0]!
    .toLowerCase();
  if (elapsed) return "duration";
  if (tokens === "general") return null;
  const time = /[hs]/.test(tokens);
  const date = /[dy]/.test(tokens) || (/m/.test(tokens) && !time);
  if (date) return time ? "datetime" : "date";
  return time ? "time" : null;
}

function readStyles(xml: Uint8Array | undefined): Array<DateStyle | null> {
  const custom = new Map<number, DateStyle | null>();
  const styles: Array<DateStyle | null> = [];
  let inCellFormats = false;
  scanXml(xml, {
    open(name, attributes) {
      if (name === "numFmt") custom.set(Number(attributes.numFmtId), dateStyleOf(attributes.formatCode ?? ""));
      else if (name === "cellXfs") inCellFormats = true;
      else if (name === "xf" && inCellFormats) {
        const id = Number(attributes.numFmtId ?? 0);
        styles.push(custom.has(id) ? custom.get(id)! : builtInStyle(id));
      }
    },
    close(name) {
      if (name === "cellXfs") inCellFormats = false;
    },
  });
  return styles;
}

const LAST_SERIAL = 2_958_466; // the day after 9999-12-31
const pad = (value: number) => String(value).padStart(2, "0");

/** Turns an Excel serial number into ISO text, or null when it is not a date Excel would show. */
function formatSerial(serial: number, style: DateStyle): string | null {
  if (serial < 0 || serial >= LAST_SERIAL) return null;
  const seconds = Math.round(serial * 86_400);
  const minutes = Math.floor(seconds / 60);
  if (style === "duration") return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;

  const clock = `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
  if (style === "time" && serial < 1) return clock;
  // Excel believes 1900 was a leap year, so its first 60 days are off by one.
  const epoch = serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const day = new Date(epoch + Math.floor(seconds / 86_400) * 86_400_000).toISOString().slice(0, 10);
  return style === "date" ? day : `${day}T${clock}`;
}

/* --------------------------------------------------------------------- XML */

interface XmlHandlers {
  open?(name: string, attributes: Record<string, string>): void;
  text?(data: string): void;
  close?(name: string): void;
}

/** Element names arrive without their namespace prefix, because some programs write <x:row> instead of <row>. */
function scanXml(xml: Uint8Array | undefined, handlers: XmlHandlers): void {
  if (!xml) return;
  const parser = new Parser(
    {
      onopentag: (name, attributes) => handlers.open?.(localName(name), attributes),
      ontext: (data) => handlers.text?.(data),
      onclosetag: (name) => handlers.close?.(localName(name)),
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.end(decodeXml(xml));
}

const localName = (name: string) => {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
};

function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}
