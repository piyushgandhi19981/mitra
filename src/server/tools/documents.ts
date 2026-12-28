import "server-only";
import { z } from "zod";
import { AppError } from "../errors";
import { extractFile } from "../files/extract";
import { filesByIds, listFiles, readBytes, readText, searchText, type FileRow } from "../files/service";
import { inspectFile } from "../files/validate";
import { comparePassages, type Passage, passagesOf } from "../text/compare";
import { truncate } from "../text/terms";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Reading the user's own files. Every query is limited to the signed-in user. */

export const fileId = z.string().trim().min(3).max(60).describe("File id, e.g. file_…");

const PART_CHARS = 12_000;

export async function requireFile(context: ToolContext, id: string): Promise<FileRow> {
  const [file] = await filesByIds(context.userId, [id]);
  if (file) return file;
  // Models sometimes use the file name instead of its id.
  const named = (await listFiles(context.userId)).filter((entry) => entry.name.toLowerCase() === id.toLowerCase());
  const best = named.find((entry) => entry.conversationId === context.conversationId) ?? named[0];
  if (best) return best;
  throw new AppError("not_found", `There is no file "${id}". Use list_files to see the ids.`, 404);
}

const cite = (context: ToolContext, file: { id: string; name: string }, location: string) =>
  context.addSource({ title: file.name, kind: "file", fileId: file.id, location: location || undefined });

const list = defineTool({
  name: "list_files",
  title: "Files",
  group: "documents",
  description: "List the user's files with their ids, newest first.",
  input: z.object({ scope: z.enum(["this_chat", "all"]).default("this_chat") }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const rows = await listFiles(context.userId, { conversationId: input.scope === "this_chat" ? context.conversationId : undefined, limit: 60 });
    if (!rows.length) return { text: input.scope === "this_chat" ? "This chat has no files. Use scope 'all' for files from other chats." : "The user has no files.", summary: "No files" };
    const lines = rows.map((file) => `- ${file.name} (id: ${file.id}, ${file.pages ? `${file.pages} pages, ` : ""}${Math.ceil(file.size / 1000)} KB, ${file.origin === "generated" ? "made by Mitra" : "uploaded"} ${file.createdAt.toISOString().slice(0, 10)})`);
    return { text: lines.join("\n"), summary: `${rows.length} file${rows.length === 1 ? "" : "s"}` };
  },
});

const read = defineTool({
  name: "read_document",
  title: "Document",
  group: "documents",
  description: "Read a file from the start or from a position. For long files, search_documents finds the right place faster.",
  input: z.object({ file_id: fileId, from: z.int().min(0).default(0).describe("Position returned by the previous call") }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const target = await requireFile(context, input.file_id);
    const { file, parts, next } = await readText(context.userId, target.id, input.from, PART_CHARS);
    if (!parts.length) {
      return { text: input.from ? "This is the end of the file." : `"${file.name}" has no readable text. ${file.warnings.join(" ") || "It may be a scan or a picture."}`, summary: "Nothing to read" };
    }
    const seen = new Map<string, number>();
    const text = parts.map((part) => {
      if (!seen.has(part.location)) seen.set(part.location, cite(context, file, part.location));
      return `[${seen.get(part.location)}]${part.location ? ` (${part.location})` : ""}\n${part.content}`;
    });
    const last = parts.at(-1)!.location;
    return {
      text: `${file.name}\n\n${text.join("\n\n")}${next === null ? "\n\n(End of the file)" : `\n\n(More follows: call again with from=${next})`}`,
      summary: `${file.name}${last ? `, up to ${last}` : ""}`,
    };
  },
});

const search = defineTool({
  name: "search_documents",
  title: "Documents",
  group: "documents",
  description: "Find passages in the user's files by keywords. Works across all files, including those from earlier chats.",
  input: z.object({ query: z.string().trim().min(2).max(300).describe("Keywords that would appear in the text"), file_ids: z.array(fileId).max(10).default([]).describe("Leave empty to search all files") }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const targets = await Promise.all(input.file_ids.map((id) => requireFile(context, id)));
    const hits = await searchText(context.userId, input.query, { fileIds: targets.map((file) => file.id), limit: 8 });
    if (!hits.length) return { text: "Nothing found. Try other keywords, or the language of the document.", summary: "Nothing found" };
    const text = hits.map((hit) => `[${cite(context, { id: hit.fileId, name: hit.name }, hit.location)}] ${hit.name}${hit.location ? `, ${hit.location}` : ""} (position ${hit.position})\n${hit.content}`);
    return { text: text.join("\n\n"), summary: `${hits.length} passages for “${truncate(input.query, 60)}”` };
  },
});

const compare = defineTool({
  name: "compare_documents",
  title: "Comparison",
  group: "documents",
  description: "Compare two files word by word: what changed, what was added, what was removed. Best for versions of the same document. For different documents on one topic, read both instead.",
  input: z.object({ first_file_id: fileId, second_file_id: fileId }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  timeoutMs: 120_000,
  async run(input, context) {
    const [first, second] = [await requireFile(context, input.first_file_id), await requireFile(context, input.second_file_id)];
    if (first.id === second.id) throw new AppError("bad_request", "These are the same file. Choose two different files.");
    const [before, after] = [await passagesIn(first), await passagesIn(second)];
    const result = comparePassages(before, after);
    const ids = [cite(context, first, ""), cite(context, second, "")];
    const at = (passage: Passage) => (passage.location ? ` (${passage.location})` : "");
    const part = (title: string, lines: string[], limit: number) => (lines.length ? `## ${title}: ${lines.length}\n${lines.slice(0, limit).join("\n")}${lines.length > limit ? `\n… and ${lines.length - limit} more` : ""}` : "");
    const total = before.length + after.length;
    const text = [
      `First: ${first.name} [${ids[0]}]\nSecond: ${second.name} [${ids[1]}]`,
      `${result.same} passages are identical (${total ? Math.round((200 * result.same) / total) : 0}% of the text).`,
      part("Changed", result.changed.map((pair) => `- First${at(pair.before)}: ${truncate(pair.before.text, 400)}\n  Second${at(pair.after)}: ${truncate(pair.after.text, 400)}`), 40),
      part("Only in the first", result.removed.map((passage) => `-${at(passage)} ${truncate(passage.text, 300)}`), 40),
      part("Only in the second", result.added.map((passage) => `-${at(passage)} ${truncate(passage.text, 300)}`), 40),
    ];
    return { text: text.filter(Boolean).join("\n\n"), summary: `${result.changed.length} changed, ${result.added.length} added, ${result.removed.length} removed` };
  },
});

/** The stored passages overlap for better search, so a comparison reads the original file again. */
async function passagesIn(file: FileRow): Promise<Passage[]> {
  const bytes = await readBytes(file.id);
  const { sections } = await extractFile(bytes, inspectFile(bytes, file.name).kind);
  const passages = passagesOf(sections);
  if (!passages.length) throw new AppError("failed", `"${file.name}" has no readable text to compare.`);
  return passages;
}

export const documentTools: ToolDefinition[] = [list, read, search, compare];
