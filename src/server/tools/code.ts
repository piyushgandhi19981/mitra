import "server-only";
import { z } from "zod";
import { AppError } from "../errors";
import { readBytes } from "../files/service";
import { decodeText, inspectFile } from "../files/validate";
import { checkSyntax, runJavascript } from "../sandbox/javascript";
import { analyzeCode } from "../text/code";
import { truncate } from "../text/terms";
import { fileId, requireFile } from "./documents";
import { defineTool, type ToolDefinition } from "./types";

/** Looking at code and running small pieces of it in a sealed sandbox. */

const analyze = defineTool({
  name: "analyze_code",
  title: "Code analysis",
  group: "code",
  description: "Get facts about source code: structure, size, syntax errors (JavaScript, JSON) and risky patterns with line numbers. Give either an uploaded file or the code itself.",
  input: z.object({
    file_id: fileId.optional(),
    code: z.string().max(100_000).optional(),
    file_name: z.string().max(200).optional().describe("Helps to detect the language, e.g. app.py"),
  }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    let source = input.code ?? "";
    let name = input.file_name ?? "";
    if (input.file_id) {
      const file = await requireFile(context, input.file_id);
      const bytes = await readBytes(file.id);
      const { kind } = inspectFile(bytes, file.name);
      if (kind !== "text" && kind !== "html") throw new AppError("failed", `"${file.name}" is not a source code file.`);
      source = decodeText(bytes);
      name = file.name;
    }
    if (!source.trim()) throw new AppError("bad_request", "Give a file_id or the code itself.");
    const report = analyzeCode(source, name);
    const syntax = await syntaxProblem(report.language, source);
    const text = [
      `${name || "Code"}: ${report.language}, ${report.lines} lines (${report.code} code, ${report.comments} comments), deepest nesting ${report.deepestNesting}`,
      syntax && `Syntax error: ${syntax}`,
      report.imports.length > 0 && `Uses: ${report.imports.join(", ")}`,
      report.symbols.length > 0 && `Structure:\n${report.symbols.map((symbol) => `- line ${symbol.line}: ${symbol.kind} ${symbol.name} (${symbol.lines} lines)`).join("\n")}`,
      `Possible problems (found by pattern, check each one):\n${report.findings.map((finding) => `- line ${finding.line} [${finding.severity}] ${finding.message}`).join("\n") || "none"}`,
    ];
    return { text: text.filter(Boolean).join("\n\n"), summary: `${report.language}, ${report.lines} lines, ${report.findings.length} notes` };
  },
});

async function syntaxProblem(language: string, source: string): Promise<string | null> {
  if (language === "JavaScript") return checkSyntax(source);
  if (language !== "JSON") return null;
  try {
    JSON.parse(source);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid JSON";
  }
}

const run = defineTool({
  name: "run_javascript",
  title: "Code result",
  group: "code",
  description: "Run a short JavaScript snippet in a sealed sandbox and get the returned value and console output. Use it for exact calculations and to test logic. There is no network, no files, no packages and no waiting for promises.",
  input: z.object({ code: z.string().trim().min(1).max(20_000).describe("Body of a function; end with a return statement") }),
  risk: "read",
  repeatable: true,
  timeoutMs: 20_000,
  async run(input) {
    const result = await runJavascript(input.code);
    const logs = result.logs ? `\nPrinted:\n${result.logs}` : "";
    if (!result.ok) throw new AppError("code_failed", `${result.error}${logs}`);
    const value = result.value === undefined ? "nothing" : JSON.stringify(result.value, null, 1);
    return { text: `Returned: ${truncate(value, 10_000)}${logs}`, summary: truncate(value.replace(/\s+/g, " "), 100) };
  },
});

export const codeTools: ToolDefinition[] = [analyze, run];
