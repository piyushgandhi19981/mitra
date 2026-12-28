import "server-only";
import { and, arrayOverlaps, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { FileOrigin, FilePreview, FileView } from "@/shared/types";
import { getDb } from "../db/client";
import { fileChunks, fileParts, files, users } from "../db/schema";
import { isHosted } from "../env";
import { AppError, errorMessage, notFound } from "../errors";
import { newId } from "../ids";
import { log } from "../log";
import { sha256 } from "../security/crypto";
import { excerpt, rank, uniqueTerms } from "../text/terms";
import { chunk, CHUNK_OVERLAP, extractFile, type Section } from "./extract";
import { inspectFile, MAX_FILE_BYTES, safeFileName } from "./validate";

/** Vercel accepts request bodies up to 4.5 MB, so larger files travel in parts. */
export const PART_BYTES = 3_000_000;
/** Neon's free plan has 1 GB in total. Online, these limits leave room for everyone and for everything else. */
const MAX_USER_BYTES = 250_000_000;
const MAX_MEMBER_BYTES = 50_000_000;
const MAX_ONLINE_BYTES = 600_000_000;

export type FileRow = typeof files.$inferSelect;

export const startUploadSchema = z.object({
  name: z.string().trim().min(1).max(300),
  size: z.number().int().positive().max(MAX_FILE_BYTES, "Files can be up to 20 MB."),
  conversationId: z.string().max(60).optional(),
});

export const fileView = (row: FileRow): FileView => ({
  id: row.id,
  name: row.name,
  mime: row.mime,
  size: row.size,
  origin: row.origin,
  status: row.status,
  pages: row.pages,
  readable: row.textChars > 0,
  warnings: row.warnings,
  conversationId: row.conversationId,
  runId: row.runId,
  createdAt: row.createdAt.toISOString(),
});

export async function getFile(userId: string, id: string): Promise<FileRow> {
  const db = await getDb();
  const [row] = await db.select().from(files).where(and(eq(files.id, id), eq(files.userId, userId))).limit(1);
  if (!row) throw notFound("File");
  return row;
}

export async function filesByIds(userId: string, ids: string[]): Promise<FileRow[]> {
  if (!ids.length) return [];
  const db = await getDb();
  return db.select().from(files).where(and(eq(files.userId, userId), inArray(files.id, ids)));
}

export async function listFiles(userId: string, filter: { conversationId?: string; origin?: FileOrigin; limit?: number } = {}): Promise<FileRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(files)
    .where(and(
      eq(files.userId, userId),
      eq(files.status, "ready"),
      filter.conversationId ? eq(files.conversationId, filter.conversationId) : undefined,
      filter.origin ? eq(files.origin, filter.origin) : undefined,
    ))
    .orderBy(desc(files.createdAt))
    .limit(filter.limit ?? 200);
}

async function assertSpace(userId: string, extra: number): Promise<void> {
  const db = await getDb();
  const [[used], [user]] = await Promise.all([
    db.select({ own: sql<number>`coalesce(sum(${files.size}) filter (where ${files.userId} = ${userId}), 0)::float8`, all: sql<number>`coalesce(sum(${files.size}), 0)::float8` }).from(files),
    db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1),
  ]);
  const limit = isHosted() && user?.role !== "owner" ? MAX_MEMBER_BYTES : MAX_USER_BYTES;
  if (Number(used?.own ?? 0) + extra > limit) {
    throw new AppError("storage_full", `Your free storage of ${limit / 1_000_000} MB is full. Delete some files and try again.`, 413);
  }
  if (isHosted() && Number(used?.all ?? 0) + extra > MAX_ONLINE_BYTES) {
    throw new AppError("storage_full", "The free storage of this Mitra is full. Someone has to delete files before new ones fit.", 413);
  }
}

export async function startUpload(userId: string, input: z.infer<typeof startUploadSchema>) {
  await assertSpace(userId, input.size);
  const db = await getDb();
  // Abandoned uploads would otherwise count against the user's storage forever.
  await db.delete(files).where(and(eq(files.userId, userId), eq(files.status, "uploading"), sql`${files.createdAt} < now() - interval '1 day'`));
  const id = newId("file");
  await db.insert(files).values({ id, userId, name: safeFileName(input.name), size: input.size, conversationId: input.conversationId ?? null, origin: "upload", status: "uploading", mime: "application/octet-stream" });
  return { id, partBytes: PART_BYTES, parts: Math.ceil(input.size / PART_BYTES) };
}

export async function savePart(userId: string, fileId: string, position: number, data: Uint8Array): Promise<void> {
  const file = await getFile(userId, fileId);
  if (file.status !== "uploading") throw new AppError("bad_request", "This upload is already finished.", 409);
  const parts = Math.ceil(file.size / PART_BYTES);
  const expected = position === parts - 1 ? file.size - PART_BYTES * (parts - 1) : PART_BYTES;
  if (!Number.isInteger(position) || position < 0 || position >= parts || data.length !== expected) {
    throw new AppError("bad_request", "This part of the upload has the wrong size. Please try again.", 400);
  }
  const db = await getDb();
  const buffer = Buffer.from(data);
  await db.insert(fileParts).values({ fileId, position, data: buffer }).onConflictDoUpdate({ target: [fileParts.fileId, fileParts.position], set: { data: buffer } });
}

/** Validates the assembled file, extracts its text and makes it searchable. */
export async function finishUpload(userId: string, fileId: string): Promise<FileRow> {
  const file = await getFile(userId, fileId);
  if (file.status !== "uploading") return file;
  const bytes = await readBytes(fileId);
  if (bytes.length !== file.size) throw new AppError("bad_request", "The upload is incomplete. Please try again.", 400);

  const db = await getDb();
  try {
    const verdict = inspectFile(bytes, file.name);
    const extraction = await extractFile(bytes, verdict.kind);
    const characters = await storeSections(userId, fileId, extraction.sections);
    const [row] = await db
      .update(files)
      .set({ status: "ready", mime: verdict.mime, sha256: sha256(bytes), pages: extraction.pages, textChars: characters, warnings: [...verdict.warnings, ...extraction.warnings] })
      .where(eq(files.id, fileId))
      .returning();
    return row!;
  } catch (error) {
    // Rejected files are removed completely; nothing questionable stays in storage.
    await db.delete(files).where(eq(files.id, fileId));
    if (error instanceof AppError) throw error;
    log.warn("File could not be processed", { fileId, error: errorMessage(error) });
    throw new AppError("unreadable_file", "This file could not be read. It may be damaged.", 422);
  }
}

async function storeSections(userId: string, fileId: string, sections: Section[]): Promise<number> {
  const db = await getDb();
  const rows = chunk(sections).map((part, position) => ({ fileId, userId, position, location: part.location, content: part.content, terms: uniqueTerms(part.content, 400) }));
  for (let start = 0; start < rows.length; start += 100) await db.insert(fileChunks).values(rows.slice(start, start + 100));
  return sections.reduce((sum, section) => sum + section.text.length, 0);
}

export async function readBytes(fileId: string): Promise<Buffer> {
  const db = await getDb();
  const rows = await db.select({ data: fileParts.data }).from(fileParts).where(eq(fileParts.fileId, fileId)).orderBy(asc(fileParts.position));
  return Buffer.concat(rows.map((row) => row.data));
}

/** One part at a time, so downloads can be streamed without holding the whole file in memory. */
export async function readPart(fileId: string, position: number): Promise<Buffer | null> {
  const db = await getDb();
  const [row] = await db.select({ data: fileParts.data }).from(fileParts).where(and(eq(fileParts.fileId, fileId), eq(fileParts.position, position))).limit(1);
  return row?.data ?? null;
}

export interface GeneratedFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** Readable version of the content, used for previews and later questions. */
  sections: Section[];
  pages?: number | null;
}

export async function saveGenerated(owner: { userId: string; conversationId: string; runId: string }, input: GeneratedFile): Promise<FileRow> {
  if (input.bytes.length > MAX_FILE_BYTES) throw new AppError("too_large", "The generated file is larger than 20 MB.", 413);
  await assertSpace(owner.userId, input.bytes.length);
  const db = await getDb();
  const id = newId("file");
  const [row] = await db
    .insert(files)
    .values({ id, ...owner, origin: "generated", status: "ready", name: safeFileName(input.name), mime: input.mime, size: input.bytes.length, sha256: sha256(input.bytes), pages: input.pages ?? null, textChars: input.sections.reduce((sum, section) => sum + section.text.length, 0) })
    .returning();
  const buffer = Buffer.from(input.bytes);
  for (let position = 0; position * PART_BYTES < buffer.length; position += 1) {
    await db.insert(fileParts).values({ fileId: id, position, data: buffer.subarray(position * PART_BYTES, (position + 1) * PART_BYTES) });
  }
  await storeSections(owner.userId, id, input.sections);
  return row!;
}

export async function deleteFile(userId: string, id: string): Promise<void> {
  await getFile(userId, id);
  const db = await getDb();
  await db.delete(files).where(and(eq(files.id, id), eq(files.userId, userId)));
}

/** Text of a file in reading order, a slice at a time. */
export async function readText(userId: string, fileId: string, from = 0, maxChars = 8_000) {
  const file = await getFile(userId, fileId);
  const db = await getDb();
  const rows = await db
    .select({ position: fileChunks.position, location: fileChunks.location, content: fileChunks.content })
    .from(fileChunks)
    .where(and(eq(fileChunks.fileId, fileId), eq(fileChunks.userId, userId), gte(fileChunks.position, from)))
    .orderBy(asc(fileChunks.position))
    .limit(60);
  const parts: typeof rows = [];
  let used = 0;
  for (const row of rows) {
    if (parts.length && used + row.content.length > maxChars) break;
    parts.push(row);
    used += row.content.length;
  }
  const last = parts.at(-1)?.position ?? from;
  const more = rows.length > parts.length || rows.length === 60;
  return { file, parts: parts.map((part, index) => ({ ...part, content: withoutOverlap(parts[index - 1], part) })), next: more ? last + 1 : null };
}

/** Passages repeat the end of the one before, which helps search but would read like a mistake. */
function withoutOverlap(previous: { location: string; content: string } | undefined, part: { location: string; content: string }): string {
  if (!previous || previous.location !== part.location) return part.content;
  for (let length = Math.min(CHUNK_OVERLAP + 10, part.content.length); length > 8; length -= 1) {
    if (previous.content.endsWith(part.content.slice(0, length).trimEnd())) return part.content.slice(length).trimStart();
  }
  return part.content;
}

export async function previewFile(userId: string, fileId: string): Promise<FilePreview> {
  const { parts, next } = await readText(userId, fileId, 0, 20_000);
  let location = "";
  const text = parts.map((part) => {
    const heading = part.location && part.location !== location && !part.location.startsWith("section") ? `— ${part.location} —\n` : "";
    location = part.location;
    return heading + part.content;
  });
  return { text: text.join("\n\n"), more: next !== null };
}

export async function searchText(userId: string, query: string, options: { fileIds?: string[]; limit?: number } = {}) {
  const terms = uniqueTerms(query, 30);
  if (!terms.length) return [];
  const db = await getDb();
  const candidates = await db
    .select({ fileId: fileChunks.fileId, name: files.name, location: fileChunks.location, content: fileChunks.content, position: fileChunks.position })
    .from(fileChunks)
    .innerJoin(files, eq(files.id, fileChunks.fileId))
    .where(and(eq(fileChunks.userId, userId), arrayOverlaps(fileChunks.terms, terms), options.fileIds?.length ? inArray(fileChunks.fileId, options.fileIds) : undefined))
    // Passages containing the most query words first, so the cut-off never drops the best match.
    .orderBy(sql`(select count(*) from unnest(${fileChunks.terms}) term where term = any(${sql.param(terms, fileChunks.terms)})) desc`)
    .limit(400);
  return rank(query, candidates, (row) => `${row.name} ${row.location} ${row.content}`)
    .slice(0, options.limit ?? 8)
    .map(({ item, score }) => ({ ...item, score, preview: excerpt(item.content, query) }));
}
