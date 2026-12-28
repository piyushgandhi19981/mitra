import "server-only";
import { z } from "zod";
import { extractFile, textSections } from "../files/extract";
import { buildDocument, buildPresentation, buildSpreadsheet } from "../files/generate";
import type { DocumentFormat, PresentationSpec, SpreadsheetSpec } from "../files/generate/types";
import { SUMMARY_LABELS } from "../files/generate/sheet-table";
import { columnName } from "../files/generate/sheet-xml";
import { readWorkbook, type WorkbookSheet } from "../files/parse/xlsx";
import { deleteFile, type FileRow, getFile, saveGenerated } from "../files/service";
import { MIME_BY_EXTENSION, safeFileName } from "../files/validate";
import { fileId } from "./documents";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Creates the files the user takes away. The result is always a new file; nothing is overwritten. */

const title = z.string().trim().min(1).max(160);
const text = (max: number) => z.string().trim().max(max);

async function store(context: ToolContext, name: string, extension: string, bytes: Uint8Array, readable: string, pages?: number): Promise<FileRow> {
  // Past the time limit the model was already told that this failed, so nothing may appear afterwards.
  context.signal.throwIfAborted();
  const file = await saveGenerated(
    { userId: context.userId, conversationId: context.conversationId, runId: context.runId },
    { name: safeFileName(`${name.slice(0, 100)}.${extension}`), mime: MIME_BY_EXTENSION[extension]!, bytes, sections: textSections(readable), pages },
  );
  context.fileCreated(file);
  return file;
}

/** Only the sources that are cited, so the reference list matches the text. */
function citedSources(context: ToolContext, content: string) {
  const cited = new Set([...content.matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1])));
  return context.sources().filter((source) => cited.has(source.id));
}

const document = defineTool({
  name: "create_document",
  title: "Document",
  group: "files",
  description: "Create a finished document. Write the complete text in Markdown with headings, tables and lists. Cite sources like [2]; the reference list is added automatically.",
  input: z.object({
    title,
    subtitle: text(200).optional(),
    format: z.enum(["docx", "pdf", "html", "md"]).default("docx").describe("docx for Word (default), pdf for printing and sharing"),
    markdown: z.string().trim().min(40, "Write the complete document text.").max(150_000).describe("The complete document, not an outline"),
  }),
  risk: "write",
  repeatable: false,
  timeoutMs: 90_000,
  async run(input, context) {
    const format: DocumentFormat = input.format;
    const bytes = await buildDocument({ title: input.title, subtitle: input.subtitle, markdown: input.markdown, sources: citedSources(context, input.markdown), date: new Date().toISOString() }, format);
    const file = await store(context, input.title, format, bytes, `# ${input.title}\n\n${input.markdown}`);
    return { text: `Created ${file.name} (id: ${file.id}). The user can already open it.`, summary: file.name };
  },
});

const chart = z.object({
  type: z.enum(["bar", "line", "pie"]),
  categories: z.array(z.string().max(80)).min(1).max(30),
  series: z.array(z.object({ name: z.string().max(80).default(""), values: z.array(z.number()).min(1).max(30) })).min(1).max(6),
});

const slide = z.object({
  title,
  layout: z.enum(["content", "section", "two_column", "quote", "big_number"]).default("content"),
  bullets: z.array(text(300)).max(8).optional().describe("Short points, not whole sentences"),
  bullets_right: z.array(text(300)).max(8).optional().describe("Second column for two_column"),
  column_titles: z.array(text(80)).max(2).optional(),
  quote: z.object({ text: text(400), by: text(120).optional() }).optional(),
  big_number: z.object({ value: text(24), label: text(160) }).optional(),
  table: z.object({ headers: z.array(text(80)).min(1).max(7), rows: z.array(z.array(text(160)).max(7)).min(1).max(12) }).optional(),
  chart: chart.optional(),
  notes: text(2_000).optional().describe("What the speaker says"),
});

const presentation = defineTool({
  name: "create_presentation",
  title: "Presentation",
  group: "files",
  description: "Create a PowerPoint presentation. Give every slide one clear message, 3 to 5 short points and speaker notes. A title slide and a sources slide are added automatically.",
  input: z.object({ title, subtitle: text(200).optional(), slides: z.array(slide).min(1).max(40) }),
  risk: "write",
  repeatable: false,
  timeoutMs: 90_000,
  async run(input, context) {
    const spec: PresentationSpec = {
      title: input.title,
      subtitle: input.subtitle,
      sources: citedSources(context, JSON.stringify(input.slides)),
      slides: input.slides.map(({ bullets_right, column_titles, big_number, ...rest }) => ({
        ...rest, bulletsRight: bullets_right, bigNumber: big_number,
        columnTitles: column_titles?.length === 2 ? [column_titles[0]!, column_titles[1]!] : undefined,
      })),
    };
    const bytes = await buildPresentation(spec);
    const readable = input.slides.map((entry) => [`# ${entry.title}`, ...(entry.bullets ?? []), ...(entry.bullets_right ?? []), entry.quote?.text, entry.big_number && `${entry.big_number.value} ${entry.big_number.label}`, entry.table && [entry.table.headers, ...entry.table.rows].map((row) => row.join(" | ")).join("\n"), entry.notes].filter(Boolean).join("\n")).join("\n\n");
    // A full slide is split in two, so the finished file knows best how many there are.
    const { pages } = await extractFile(bytes, "pptx");
    const file = await store(context, input.title, "pptx", bytes, readable, pages ?? undefined);
    return { text: `Created ${file.name} with ${input.slides.length} slides plus a title slide (id: ${file.id}). The user can already open it.`, summary: `${file.name}, ${input.slides.length} slides` };
  },
});

const kind = z.enum(["text", "number", "integer", "currency", "percent", "date"]);
const total = z.enum(["sum", "average", "min", "max", "count"]);
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional().describe("e.g. INR, for kind currency");

const sheet = z.object({
  name: text(31).min(1),
  title: text(160).optional(),
  columns: z.array(z.object({ header: text(80).min(1), kind: kind.optional(), currency, total: total.optional().describe("Adds a live formula below the column") })).min(1).max(40),
  rows: z.array(z.array(z.union([z.string().max(2_000), z.number(), z.boolean(), z.null()])).max(40)).max(5_000).describe("One list per row, in column order. Percent values as fractions (0.12), dates as YYYY-MM-DD"),
  computed: z.array(z.object({ header: text(80).min(1), formula: text(300).min(1), kind: kind.optional(), currency, total: total.optional() })).max(10).optional().describe("Formula columns, e.g. {header:'Total', formula:'{Price}*{Quantity}'}"),
  chart: z.object({ type: z.enum(["bar", "line", "pie"]), title: text(120), category: text(80), series: z.array(text(80)).min(1).max(5) }).optional().describe("Uses column headers"),
  notes: text(1_000).optional(),
});

const spreadsheet = defineTool({
  name: "create_spreadsheet",
  title: "Spreadsheet",
  group: "files",
  description: "Create an Excel workbook with formatted tables, live formulas, totals and charts. Use formula columns and total:'sum' on a column instead of calculating values yourself or adding a separate sheet for totals.",
  input: z.object({ title, sheets: z.array(sheet).min(1).max(12) }),
  risk: "write",
  repeatable: false,
  timeoutMs: 90_000,
  async run(input, context) {
    const { file, facts } = await saveSpreadsheet(context, input);
    const rows = input.sheets.reduce((sum, entry) => sum + entry.rows.length, 0);
    return { text: `Created ${file.name} with ${input.sheets.length} sheet(s) and ${rows} rows (id: ${file.id}). The user can already open it.${facts}`, summary: `${file.name}, ${rows} rows` };
  },
});

export async function saveSpreadsheet(context: ToolContext, spec: SpreadsheetSpec): Promise<{ file: FileRow; facts: string }> {
  const bytes = await buildSpreadsheet(spec);
  // Read back the finished workbook, so the preview shows exactly what Excel will show.
  const { sheets } = readWorkbook(bytes, { maxRows: 2_000 });
  const readable = sheets.map((entry) => `# ${entry.name}\n${entry.rows.map((row) => row.map((cell) => cell ?? "").join(" | ")).join("\n")}`).join("\n\n");
  return { file: await store(context, spec.title, "xlsx", bytes, readable, spec.sheets.length), facts: workbookFacts(sheets) };
}

/** What the finished workbook really adds up to. Without this, a small model likes to state totals it made up. */
export function workbookFacts(sheets: WorkbookSheet[]): string {
  const totals: string[] = [];
  const open: string[] = [];
  for (const { name, rows } of sheets) {
    const headers = rows.find((row) => row.filter((cell) => cell !== null && cell !== "").length > 1) ?? [];
    rows.forEach((row, index) => {
      const figures = SUMMARY_LABELS.has(String(row[0])) ? row.flatMap((cell, column) => (typeof cell === "number" ? [`${headers[column] ?? columnName(column)} = ${Math.round(cell * 100) / 100}`] : [])) : [];
      if (figures.length) totals.push(`${name}, ${row[0]}: ${figures.join(", ")}.`);
      row.forEach((cell, column) => typeof cell === "string" && cell.startsWith("=") && open.push(`${name}!${columnName(column)}${index + 1}`));
    });
  }
  return [
    totals.length > 0 && `\nThe file says: ${totals.slice(0, 12).join(" ")} If your answer mentions totals, use exactly these numbers.`,
    open.length > 0 && `\nExcel calculates these cells when the file is opened, so do not state their results: ${open.slice(0, 12).join(", ")}.`,
  ].filter(Boolean).join("");
}

const remove = defineTool({
  name: "delete_file",
  title: "Delete file",
  group: "files",
  description: "Delete one of the user's files for good. Only when the user asks for it. The user confirms it first.",
  input: z.object({ file_id: fileId }),
  risk: "consequential",
  repeatable: false,
  async approval(input, context) {
    const file = await getFile(context.userId, input.file_id);
    return { title: `Delete “${file.name}”`, reason: "This removes the file for good. It cannot be undone.", details: [{ label: "File", value: file.name }, { label: "Size", value: `${Math.ceil(file.size / 1000)} KB` }] };
  },
  async run(input, context) {
    const file = await getFile(context.userId, input.file_id);
    await deleteFile(context.userId, file.id);
    return { text: `Deleted ${file.name}.`, summary: `Deleted ${file.name}` };
  },
});

export const fileTools: ToolDefinition[] = [document, presentation, spreadsheet, remove];
