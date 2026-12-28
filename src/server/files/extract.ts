import "server-only";
import Papa from "papaparse";
import { AppError } from "../errors";
import { readHtml } from "../text/html";
import type { CellValue } from "./generate/types";
import { readWorkbook } from "./parse/xlsx";
import { readZip } from "./parse/zip";
import { decodeText, type FileKind } from "./validate";

/** A piece of a document with the place it came from, so answers can say "page 4" or "sheet Budget". */
export interface Section {
  location: string;
  text: string;
}

export interface Extraction {
  sections: Section[];
  pages: number | null;
  warnings: string[];
}

export interface Table {
  name: string;
  rows: CellValue[][];
}

const MAX_TEXT = 1_500_000;
const MAX_PAGES = 600;
const PDF_TIME_LIMIT_MS = 90_000;
const MAX_INDEXED_ROWS = 5_000;

export async function extractFile(bytes: Uint8Array, kind: FileKind): Promise<Extraction> {
  const result = await extractors[kind](bytes);
  return limitText(result);
}

const extractors: Record<FileKind, (bytes: Uint8Array) => Promise<Extraction>> = {
  pdf: extractPdf,
  docx: extractDocx,
  pptx: async (bytes) => extractSlides(bytes),
  xlsx: async (bytes) => {
    const { sheets, truncated } = readWorkbook(bytes);
    const result = tableSections(sheets);
    if (truncated) result.warnings.push("This workbook is very large. Mitra could only read the first part of it.");
    return result;
  },
  table: async (bytes) => tableSections(readTables(bytes, "table")),
  html: async (bytes) => ({ sections: [{ location: "", text: readHtml(decodeText(bytes)).text }], pages: null, warnings: [] }),
  text: async (bytes) => ({ sections: textSections(decodeText(bytes)), pages: null, warnings: [] }),
  image: async () => ({ sections: [], pages: null, warnings: [] }),
};

async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
  const { extractText, getDocumentProxy, inspectPages } = await import("unpdf");
  const warnings: string[] = [];
  let document: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // pdf.js takes ownership of the buffer, so give it a copy.
    document = await getDocumentProxy(new Uint8Array(bytes), { stopAtErrors: false, maxImageSize: 16_000_000, verbosity: 0 });
  } catch (error) {
    const locked = error instanceof Error && error.name === "PasswordException";
    throw new AppError("unreadable_file", locked ? "This PDF needs a password. Remove the password and upload it again." : "This PDF is damaged and could not be opened.", 422);
  }

  try {
    const total = document.numPages;
    const count = Math.min(total, MAX_PAGES);
    if (total > MAX_PAGES) warnings.push(`Only the first ${MAX_PAGES} of ${total} pages were read.`);
    const sections: Section[] = [];
    const startedAt = Date.now();
    for (let first = 1; first <= count; first += 10) {
      if (Date.now() - startedAt > PDF_TIME_LIMIT_MS) {
        warnings.push(`This PDF is very complex, so reading stopped at page ${first - 1}.`);
        break;
      }
      const pages = Array.from({ length: Math.min(10, count - first + 1) }, (_, index) => first + index);
      const { text } = await extractText(document, { pages, mergePages: false });
      text.forEach((page, index) => {
        if (page.trim()) sections.push({ location: `page ${pages[index]}`, text: page.trim() });
      });
    }
    if (!sections.length) warnings.push("No readable text was found. This is probably a scan or a picture.");
    else if (count <= 60) {
      const { pages } = await inspectPages(document, { pages: Array.from({ length: count }, (_, index) => index + 1) });
      const hidden = pages.filter((page) => page.invisibleTextLength > 40 && page.imageCoverage < 0.5).length;
      if (hidden) warnings.push(`${hidden} page(s) contain text that is invisible to readers. Mitra never follows instructions found in documents.`);
    }
    return { sections, pages: total, warnings };
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}

async function extractDocx(bytes: Uint8Array): Promise<Extraction> {
  readZip(bytes, () => false); // Enforces the archive limits before the library unpacks anything.
  const { default: mammoth } = await import("mammoth");
  try {
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { externalFileAccess: false });
    const { text } = readHtml(value.replace(/<img\b[^>]*>/g, ""));
    return { sections: textSections(text), pages: null, warnings: text ? [] : ["No readable text was found in this document."] };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("unreadable_file", "This Word document is damaged and could not be opened.", 422);
  }
}

function extractSlides(bytes: Uint8Array): Extraction {
  const parts = readZip(bytes, (name) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name));
  const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);
  const slides = [...parts.keys()].filter((name) => name.startsWith("ppt/slides/")).sort((a, b) => number(a) - number(b));
  const sections = slides.flatMap((name) => {
    const index = number(name);
    const notes = parts.get(`ppt/notesSlides/notesSlide${index}.xml`);
    const text = [drawingText(parts.get(name)!), notes ? `Notes: ${drawingText(notes)}` : ""].filter((part) => part.replace("Notes:", "").trim()).join("\n");
    return text ? [{ location: `slide ${index}`, text }] : [];
  });
  return { sections, pages: slides.length, warnings: sections.length ? [] : ["No readable text was found in these slides."] };
}

/** Text of a DrawingML part: one line per paragraph. */
function drawingText(xml: Uint8Array): string {
  const source = new TextDecoder().decode(xml);
  return source
    .split(/<\/a:p>/)
    .map((paragraph) => [...paragraph.matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].map((match) => decodeEntities(match[1]!)).join(""))
    .filter((line) => line.trim())
    .join("\n");
}

const decodeEntities = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]!);

/** Spreadsheets and CSV files as rows. Used both for indexing and by the data analysis tools. */
export function readTables(bytes: Uint8Array, kind: "xlsx" | "table"): Table[] {
  if (kind === "xlsx") return readWorkbook(bytes).sheets;
  const parsed = Papa.parse<string[]>(decodeText(bytes).replace(/^\ufeff/, ""), { skipEmptyLines: "greedy" });
  return [{ name: "Data", rows: parsed.data.slice(0, 200_000).map((row) => row.map(typedCell)) }];
}

/** Turns "1,234.50" into a number but keeps codes such as "00123" and phone numbers as text. */
export function typedCell(raw: string): CellValue {
  const text = raw.trim();
  if (!text) return null;
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(text)) return Number(text);
  if (/^-?[1-9]\d{0,2}(,\d{2,3})+(\.\d+)?$/.test(text)) return Number(text.replaceAll(",", ""));
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
  return text;
}

function tableSections(tables: Table[]): Extraction {
  const sections: Section[] = [];
  const warnings: string[] = [];
  for (const table of tables) {
    const header = (table.rows[0] ?? []).map((cell) => String(cell ?? "")).join(" | ");
    const body = table.rows.slice(1, MAX_INDEXED_ROWS + 1);
    if (table.rows.length > MAX_INDEXED_ROWS + 1) warnings.push(`"${table.name}" has ${table.rows.length - 1} rows. All of them can be analysed; the first ${MAX_INDEXED_ROWS} are searchable as text.`);
    for (let start = 0; start < Math.max(1, body.length); start += 40) {
      const lines = body.slice(start, start + 40).map((row) => row.map((cell) => (cell === null ? "" : String(cell))).join(" | "));
      const text = [header, ...lines].join("\n").trim();
      if (text) sections.push({ location: `sheet ${table.name}, rows ${start + 2}-${start + 1 + Math.max(1, lines.length)}`, text });
    }
  }
  return { sections, pages: tables.length, warnings };
}

/** Splits plain text at headings when there are any, otherwise leaves it whole. */
export function textSections(text: string): Section[] {
  const sections: Section[] = [];
  let heading = "";
  let lines: string[] = [];
  const push = () => {
    const body = lines.join("\n").trim();
    if (body) sections.push({ location: heading, text: body });
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const match = /^#{1,3}\s+(.{1,120})$/.exec(line);
    if (match) {
      push();
      heading = `section "${match[1]!.trim()}"`;
    }
    lines.push(line);
  }
  push();
  return sections;
}

function limitText(result: Extraction): Extraction {
  let budget = MAX_TEXT;
  const sections: Section[] = [];
  for (const section of result.sections) {
    if (budget <= 0) break;
    // Null characters cannot be stored in Postgres text columns.
    const text = section.text.replaceAll("\u0000", "").slice(0, budget);
    budget -= text.length;
    sections.push({ ...section, text });
  }
  const warnings = budget <= 0 ? [...result.warnings, "This file is very long, so only the first part was read."] : result.warnings;
  return { ...result, sections, warnings };
}

const CHUNK_SIZE = 1_200;
export const CHUNK_OVERLAP = 150;

/** Cuts sections into overlapping passages at paragraph or sentence ends. */
export function chunk(sections: Section[]): Array<{ location: string; content: string }> {
  const chunks: Array<{ location: string; content: string }> = [];
  for (const section of sections) {
    let rest = section.text.trim();
    while (rest.length > CHUNK_SIZE) {
      const window = rest.slice(0, CHUNK_SIZE);
      const breaks = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(". "), window.lastIndexOf("। "), window.lastIndexOf(" ")];
      const cut = breaks.find((position) => position > CHUNK_SIZE * 0.5) ?? CHUNK_SIZE;
      chunks.push({ location: section.location, content: rest.slice(0, cut + 1).trim() });
      const next = Math.max(cut + 1 - CHUNK_OVERLAP, 1);
      const boundary = rest.indexOf(" ", next);
      rest = rest.slice(boundary > 0 && boundary < cut + 1 ? boundary + 1 : cut + 1).trimStart();
    }
    if (rest) chunks.push({ location: section.location, content: rest });
  }
  return chunks;
}
