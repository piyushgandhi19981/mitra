import "server-only";
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { ACTIVE_RUN_STATUSES, type ConversationDetail, type ConversationView, type MessageView, type Source } from "@/shared/types";
import { getDb } from "../db/client";
import { conversations, files, messages, runs } from "../db/schema";
import { AppError, notFound } from "../errors";
import { filesByIds, fileView, readBytes, type FileRow } from "../files/service";
import { newId } from "../ids";
import { listMemories, type MemoryRow } from "../memory/service";
import { titleFrom } from "../runs/intent";
import type { HistoryItem, ImagePart } from "../runs/transcript";
import { runViews, type RunRow } from "../runs/views";
import { uniqueTerms } from "../text/terms";

/** Conversations and messages. Starting work means storing a message together with a queued run. */

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5_000_000;
const HISTORY_MESSAGES = 20;

type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

export const chatSchema = z.object({
  conversationId: z.string().max(60).optional(),
  message: z.string().trim().min(1, "Write a message first.").max(20_000, "This message is too long. Attach the text as a file instead."),
  fileIds: z.array(z.string().max(60)).max(10, "Attach up to 10 files at a time.").default([]),
  mode: z.enum(["auto", "chat", "task"]).default("auto"),
  model: z.string().max(200).regex(/^(auto|[a-z0-9-]+\/.+)$/).default("auto"),
});

export const conversationPatchSchema = z.object({ title: z.string().trim().min(1).max(120).optional(), pinned: z.boolean().optional() });

export async function getConversation(userId: string, id: string): Promise<ConversationRow> {
  const db = await getDb();
  const [row] = await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId))).limit(1);
  if (!row) throw notFound("Conversation");
  return row;
}

/** Stores the message and queues the work. The client then opens the run's stream to watch it. */
export async function startChat(userId: string, input: z.output<typeof chatSchema>): Promise<{ conversation: ConversationView; message: MessageView; runId: string }> {
  const db = await getDb();
  const known = input.conversationId ? await getConversation(userId, input.conversationId) : null;
  if (known) {
    const [busy] = await db.select({ id: runs.id }).from(runs).where(and(eq(runs.conversationId, known.id), inArray(runs.status, ACTIVE_RUN_STATUSES))).limit(1);
    if (busy) throw new AppError("busy", "Mitra is still working on your last message. Pause or stop it first.", 409);
  }
  const ids = { conversation: known?.id ?? newId("conv"), message: newId("msg"), run: newId("run") };
  const attached = await db.transaction(async (tx) => {
    if (known) await tx.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, known.id));
    else await tx.insert(conversations).values({ id: ids.conversation, userId, title: titleFrom(input.message) });
    await tx.insert(messages).values({ id: ids.message, conversationId: ids.conversation, userId, role: "user", content: input.message, fileIds: input.fileIds, runId: ids.run, terms: uniqueTerms(input.message) });
    await tx.insert(runs).values({ id: ids.run, userId, conversationId: ids.conversation, userMessageId: ids.message, goal: input.message, mode: input.mode, status: "queued", modelPreference: input.model });
    const wanted = [...new Set(input.fileIds)];
    if (!wanted.length) return [];
    const rows = await tx.update(files).set({ conversationId: ids.conversation }).where(and(eq(files.userId, userId), inArray(files.id, wanted), eq(files.status, "ready"))).returning();
    if (rows.length !== wanted.length) throw notFound("An attached file");
    return rows;
  });
  const conversation = await getConversation(userId, ids.conversation);
  const [message] = await db.select().from(messages).where(eq(messages.id, ids.message)).limit(1);
  return { conversation: { ...conversationView(conversation), runStatus: "queued" }, message: messageView(message!, attached), runId: ids.run };
}

/* ----------------------------------------------------- for the engine */

export interface ConversationContext {
  /** The user's request with a list of the files it refers to. */
  request: string;
  history: HistoryItem[];
  files: FileRow[];
  images: ImagePart[];
  memories: MemoryRow[];
}

export async function loadConversation(run: RunRow): Promise<ConversationContext> {
  const db = await getDb();
  const [current] = await db.select().from(messages).where(eq(messages.id, run.userMessageId)).limit(1);
  if (!current) throw notFound("Message");
  const [earlier, all, memories] = await Promise.all([
    db.select({ role: messages.role, content: messages.content }).from(messages).where(and(eq(messages.conversationId, run.conversationId), lt(messages.createdAt, current.createdAt))).orderBy(desc(messages.createdAt)).limit(HISTORY_MESSAGES),
    db.select().from(files).where(and(eq(files.conversationId, run.conversationId), eq(files.userId, run.userId), eq(files.status, "ready"))).orderBy(asc(files.createdAt)),
    listMemories(run.userId),
  ]);
  const attached = all.filter((file) => current.fileIds.includes(file.id));
  const others = all.filter((file) => !current.fileIds.includes(file.id) && file.runId !== run.id);
  const images: ImagePart[] = [];
  for (const file of attached.filter((entry) => entry.mime.startsWith("image/") && entry.size <= MAX_IMAGE_BYTES).slice(0, MAX_IMAGES)) {
    images.push({ data: await readBytes(file.id), mediaType: file.mime });
  }
  const lists = [
    attached.length > 0 && `Attached files:\n${attached.map(describeFile).join("\n")}`,
    others.length > 0 && `Other files in this chat:\n${others.slice(-15).map(describeFile).join("\n")}`,
  ].filter(Boolean);
  return { request: [current.content, ...lists].join("\n\n"), history: earlier.reverse(), files: [...attached, ...others], images, memories };
}

function describeFile(file: FileRow): string {
  const size = file.pages ? `${file.pages} page${file.pages === 1 ? "" : "s"}` : `${Math.ceil(file.size / 1000)} KB`;
  const state = file.mime.startsWith("image/") ? "image" : file.textChars ? "" : "no readable text";
  return `- ${file.name} (id: ${file.id}, ${[size, state].filter(Boolean).join(", ")})`;
}

/** Stores the final answer with the files and the sources it used. */
export async function completeRun(run: RunRow, content: string, sources: Source[]): Promise<MessageView> {
  const db = await getDb();
  const cited = new Set([...content.matchAll(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g)].flatMap((match) => match[1]!.split(",").map(Number)));
  const used = sources.filter((source) => cited.has(source.id));
  const created = await db.select().from(files).where(and(eq(files.runId, run.id), eq(files.userId, run.userId))).orderBy(asc(files.createdAt));
  // A corrected file takes the place of the earlier one with the same name. Both stay on the Files page.
  const latest = [...new Map(created.map((file) => [file.name, file])).values()];
  const [row] = await db
    .insert(messages)
    .values({ id: newId("msg"), conversationId: run.conversationId, userId: run.userId, role: "assistant", content, fileIds: latest.map((file) => file.id), sources: used, runId: run.id, terms: uniqueTerms(content) })
    .returning();
  await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, run.conversationId));
  return messageView(row!, latest);
}

/* ------------------------------------------------------ for the apps */

const conversationView = (row: ConversationRow): ConversationView => ({ id: row.id, title: row.title, pinned: row.pinned, updatedAt: row.updatedAt.toISOString(), runStatus: null });

const messageView = (row: MessageRow, attached: FileRow[]): MessageView => ({
  id: row.id, role: row.role, content: row.content, sources: row.sources, runId: row.runId, createdAt: row.createdAt.toISOString(),
  files: row.fileIds.flatMap((id) => attached.filter((file) => file.id === id)).map(fileView),
});

export async function listConversations(userId: string): Promise<ConversationView[]> {
  const db = await getDb();
  const rows = await db.select().from(conversations).where(eq(conversations.userId, userId)).orderBy(desc(conversations.pinned), desc(conversations.updatedAt)).limit(300);
  const latest = await db
    .selectDistinctOn([runs.conversationId], { conversationId: runs.conversationId, status: runs.status })
    .from(runs)
    .where(eq(runs.userId, userId))
    .orderBy(runs.conversationId, desc(runs.createdAt));
  const statuses = new Map(latest.map((run) => [run.conversationId, run.status]));
  return rows.map((row) => ({ ...conversationView(row), runStatus: statuses.get(row.id) ?? null }));
}

export async function conversationDetail(userId: string, id: string): Promise<ConversationDetail> {
  const conversation = await getConversation(userId, id);
  const db = await getDb();
  const [rows, work] = await Promise.all([
    db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt)).limit(1_000),
    db.select().from(runs).where(eq(runs.conversationId, id)).orderBy(asc(runs.createdAt)).limit(300),
  ]);
  const attached = await filesByIds(userId, [...new Set(rows.flatMap((row) => row.fileIds))]);
  return { ...conversationView(conversation), runStatus: work.at(-1)?.status ?? null, messages: rows.map((row) => messageView(row, attached)), runs: await runViews(work) };
}

export async function updateConversation(userId: string, id: string, patch: z.output<typeof conversationPatchSchema>): Promise<ConversationView> {
  await getConversation(userId, id);
  const db = await getDb();
  const [row] = await db.update(conversations).set(patch).where(and(eq(conversations.id, id), eq(conversations.userId, userId))).returning();
  return conversationView(row!);
}

/** Removes the chat with its work and files. Running work notices that its lease is gone and stops. */
export async function deleteConversation(userId: string, id: string): Promise<void> {
  await getConversation(userId, id);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.delete(files).where(and(eq(files.conversationId, id), eq(files.userId, userId)));
    await tx.delete(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  });
}
