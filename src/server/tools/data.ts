import "server-only";
import { z } from "zod";
import { AppError } from "../errors";
import { readTables, type Table } from "../files/extract";
import type { CellValue } from "../files/generate/types";
import { readBytes } from "../files/service";
import { inspectFile } from "../files/validate";
import { runJavascript } from "../sandbox/javascript";
import { truncate } from "../text/terms";
import { fileId, requireFile } from "./documents";
import { saveSpreadsheet } from "./files";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Working with tables. Numbers are calculated by code, never guessed by the model. */

type Row = Record<string, CellValue>;

interface DataTable {
  name: string;
  columns: string[];
  rows: Row[];
}

async function loadTables(context: ToolContext, id: string): Promise<{ file: string; fileId: string; tables: DataTable[] }> {
  const file = await requireFile(context, id);
  const bytes = await readBytes(file.id);
  const { kind } = inspectFile(bytes, file.name);
  if (kind !== "xlsx" && kind !== "table") throw new AppError("failed", `"${file.name}" is not a table. Excel and CSV files can be analysed.`);
  const tables = readTables(bytes, kind).filter((table) => table.rows.length).map(toDataTable);
  if (!tables.length) throw new AppError("failed", `"${file.name}" contains no data.`);
  return { file: file.name, fileId: file.id, tables };
}

/** Uses the first row that looks like a heading as column names. */
export function toDataTable(table: Table): DataTable {
  const width = Math.max(...table.rows.slice(0, 50).map((row) => row.filter((cell) => cell !== null && cell !== "").length));
  const headerIndex = Math.max(0, table.rows.slice(0, 20).findIndex((row) => {
    const filled = row.filter((cell) => cell !== null && cell !== "");
    return filled.length >= Math.max(1, width * 0.7) && filled.every((cell) => typeof cell === "string");
  }));
  const header = table.rows[headerIndex] ?? [];
  const columns: string[] = [];
  const count = Math.max(...table.rows.slice(headerIndex, headerIndex + 200).map((row) => row.length));
  for (let index = 0; index < count; index += 1) {
    const base = String(header[index] ?? "").replace(/\s+/g, " ").trim() || `Column ${index + 1}`;
    let name = base;
    for (let copy = 2; columns.includes(name); copy += 1) name = `${base} (${copy})`;
    columns.push(name);
  }
  const rows = table.rows
    .slice(headerIndex + 1)
    .filter((row) => row.some((cell) => cell !== null && cell !== ""))
    .map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index] ?? null])));
  return { name: table.name, columns, rows };
}

/** What is in a column: its type, gaps, range and examples. */
function describeColumn(table: DataTable, column: string): string {
  const values = table.rows.map((row) => row[column] ?? null);
  const filled = values.filter((value) => value !== null && value !== "");
  const numbers = filled.filter((value) => typeof value === "number");
  const distinct = new Set(filled);
  const missing = values.length - filled.length;
  const gaps = missing ? `, ${missing} empty` : "";
  if (numbers.length && numbers.length >= filled.length * 0.8) {
    const sum = numbers.reduce((total, value) => total + value, 0);
    const round = (value: number) => Number(value.toPrecision(8));
    const min = numbers.reduce((low, value) => Math.min(low, value), Infinity);
    const max = numbers.reduce((high, value) => Math.max(high, value), -Infinity);
    return `- "${column}": number, ${round(min)} to ${round(max)}, average ${round(sum / numbers.length)}, sum ${round(sum)}${filled.length > numbers.length ? `, ${filled.length - numbers.length} not numeric` : ""}${gaps}`;
  }
  const dates = filled.filter((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)).map(String).sort();
  if (dates.length && dates.length >= filled.length * 0.8) return `- "${column}": date, ${dates[0]} to ${dates.at(-1)}${gaps}`;
  const examples = [...distinct].slice(0, 5).map((value) => truncate(String(value), 40)).join(", ");
  return `- "${column}": text, ${distinct.size} different (${examples})${gaps}`;
}

const inspect = defineTool({
  name: "inspect_table",
  title: "Table",
  group: "data",
  description: "Look at an Excel or CSV file: sheets, columns, types, ranges and the first rows. Always do this before analyze_data.",
  input: z.object({ file_id: fileId, sheet: z.string().max(100).optional() }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  timeoutMs: 90_000,
  async run(input, context) {
    const { file, fileId: id, tables } = await loadTables(context, input.file_id);
    const chosen = input.sheet ? tables.filter((table) => table.name.toLowerCase() === input.sheet!.toLowerCase()) : tables.slice(0, 6);
    if (!chosen.length) throw new AppError("not_found", `There is no sheet "${input.sheet}". Sheets: ${tables.map((table) => table.name).join(", ")}`);
    const source = context.addSource({ title: file, kind: "file", fileId: id });
    const text = chosen.map((table) => {
      const sample = table.rows.slice(0, 5).map((row) => JSON.stringify(row)).join("\n");
      return `## Sheet "${table.name}": ${table.rows.length} rows\n${table.columns.slice(0, 60).map((column) => describeColumn(table, column)).join("\n")}\nFirst rows:\n${truncate(sample, 3_000)}`;
    });
    return { text: `[${source}] ${file}\nSheets: ${tables.map((table) => table.name).join(", ")}\n\n${text.join("\n\n")}`, summary: `${file}: ${chosen.reduce((sum, table) => sum + table.rows.length, 0)} rows` };
  },
});

const analyze = defineTool({
  name: "analyze_data",
  title: "Calculation",
  group: "data",
  description:
    "Calculate with table data using JavaScript. `rows` holds the first sheet as objects keyed by column name, `sheets` holds all sheets by name. Return the result, e.g. `return Object.entries(Object.groupBy(rows, r => r.City)).map(([city, list]) => ({ city, total: list.reduce((s, r) => s + r.Sales, 0) }))`. Return a list of objects and set save_as to get an Excel file.",
  input: z.object({
    file_id: fileId,
    code: z.string().trim().min(3).max(12_000).describe("Body of a JavaScript function without network or files"),
    save_as: z.string().trim().max(100).optional().describe("Title for an Excel file with the result"),
  }),
  risk: "write",
  repeatable: false,
  untrusted: true,
  timeoutMs: 90_000,
  async run(input, context) {
    const { file, tables } = await loadTables(context, input.file_id);
    const sheets = Object.fromEntries(tables.map((table) => [table.name, table.rows]));
    const result = await runJavascript(input.code, { sheets, rows: tables[0]!.rows });
    const logs = result.logs ? `\nPrinted:\n${result.logs}` : "";
    if (!result.ok) throw new AppError("code_failed", `${result.error}${logs}\nColumns of the first sheet: ${tables[0]!.columns.join(", ")}`);
    if (result.value === undefined && !result.logs) throw new AppError("code_failed", "The code returned nothing. End it with a return statement.");
    const shown = truncate(JSON.stringify(result.value, null, 1) ?? "", 12_000);
    if (!input.save_as) return { text: `Result:\n${shown}${logs}`, summary: Array.isArray(result.value) ? `${result.value.length} rows` : truncate(shown.replace(/\s+/g, " "), 80) };

    const table = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1).max(50_000).safeParse(result.value);
    if (!table.success) throw new AppError("code_failed", "To save an Excel file, return a list of objects with plain values.");
    const columns = [...new Set(table.data.slice(0, 200).flatMap((row) => Object.keys(row)))].slice(0, 50);
    const { file: saved } = await saveSpreadsheet(context, {
      title: input.save_as,
      sheets: [{ name: "Result", columns: columns.map((header) => ({ header })), rows: table.data.map((row) => columns.map((column) => row[column] ?? null)), notes: `Calculated from ${file}` }],
    });
    return { text: `Saved as ${saved.name} (id: ${saved.id}).\nResult:\n${truncate(shown, 6_000)}${logs}`, summary: `${table.data.length} rows saved as ${saved.name}` };
  },
});

export const dataTools: ToolDefinition[] = [inspect, analyze];
