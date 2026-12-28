import "server-only";
import { and, arrayOverlaps, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { MemoryView, SearchHit } from "@/shared/types";
import { getDb } from "../db/client";
import { conversations, memories, messages } from "../db/schema";
import { AppError, notFound } from "../errors";
import { newId } from "../ids";
import { estimateTokens, excerpt, rank, uniqueTerms } from "../text/terms";
import { sensitivityOf } from "./sensitive";

/**
 * Long-term memory that belongs to the user. Mitra may only suggest something; it becomes a memory
 * when the user accepts it. Everything can be read, changed, deleted or switched off.
 */

export type MemoryRow = typeof memories.$inferSelect;

const MAX_MEMORIES = 500;
const content = z.string().trim().min(3, "Write a little more.").max(500, "Keep each memory under 500 characters.");
export const CATEGORIES = ["general", "preference", "person", "work", "project", "place"] as const;

export const memorySchema = z.object({ content, category: z.enum(CATEGORIES).default("general") });
export const memoryPatchSchema = z.object({ content: content.optional(), category: z.enum(CATEGORIES).optional(), accept: z.literal(true).optional() });

export const memoryView = (row: MemoryRow): MemoryView => ({
  id: row.id, content: row.content, category: row.category, status: row.status, source: row.source, sensitive: row.sensitive,
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
});

export async function listMemories(userId: string): Promise<MemoryRow[]> {
  const db = await getDb();
  return db.select().from(memories).where(eq(memories.userId, userId)).orderBy(desc(memories.updatedAt)).limit(MAX_MEMORIES * 2);
}

/** Refuses secrets for everyone, including the user: a password does not belong in a note that is sent to AI models. */
function checked(text: string): { content: string; sensitive: boolean; terms: string[] } {
  const sensitivity = sensitivityOf(text);
  if (sensitivity === "secret") throw new AppError("secret_not_allowed", "This looks like a password, key, card or ID number. Mitra never stores those.", 422);
  return { content: text, sensitive: sensitivity === "private", terms: uniqueTerms(text, 100) };
}

async function assertRoom(userId: string): Promise<void> {
  const db = await getDb();
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(memories).where(eq(memories.userId, userId));
  if ((row?.count ?? 0) >= MAX_MEMORIES) throw new AppError("memory_full", "Your memory list is full. Delete a few old entries first.", 409);
}

export async function saveMemory(userId: string, input: z.output<typeof memorySchema>): Promise<MemoryRow> {
  await assertRoom(userId);
  const db = await getDb();
  const [row] = await db.insert(memories).values({ id: newId("mem"), userId, category: input.category, status: "active", source: "user", ...checked(input.content) }).returning();
  return row!;
}

/** Called by the assistant. The suggestion waits for the user, and anything private is not even suggested. */
export async function suggestMemory(userId: string, input: z.output<typeof memorySchema>): Promise<"suggested" | "known" | "private"> {
  if (sensitivityOf(input.content) !== "none") return "private";
  const existing = await listMemories(userId);
  const wanted = uniqueTerms(input.content, 100);
  const known = existing.some((row) => wanted.length > 0 && wanted.filter((term) => row.terms.includes(term)).length / wanted.length > 0.8);
  if (known) return "known";
  await assertRoom(userId);
  const db = await getDb();
  await db.insert(memories).values({ id: newId("mem"), userId, category: input.category, status: "proposed", source: "assistant", ...checked(input.content) });
  return "suggested";
}

export async function updateMemory(userId: string, id: string, patch: z.output<typeof memoryPatchSchema>): Promise<MemoryRow> {
  const db = await getDb();
  const [row] = await db
    .update(memories)
    .set({ ...(patch.content ? checked(patch.content) : {}), ...(patch.category ? { category: patch.category } : {}), ...(patch.accept ? { status: "active" as const } : {}), updatedAt: new Date() })
    .where(and(eq(memories.id, id), eq(memories.userId, userId)))
    .returning();
  if (!row) throw notFound("Memory");
  return row;
}

export async function deleteMemory(userId: string, id: string): Promise<void> {
  const db = await getDb();
  const rows = await db.delete(memories).where(and(eq(memories.id, id), eq(memories.userId, userId))).returning({ id: memories.id });
  if (!rows.length) throw notFound("Memory");
}

export async function deleteAllMemories(userId: string): Promise<number> {
  const db = await getDb();
  return (await db.delete(memories).where(eq(memories.userId, userId)).returning({ id: memories.id })).length;
}

/** Memories worth telling the model about: the ones related to the request, then the newest preferences. */
export function recallFor(request: string, rows: MemoryRow[], maxTokens: number): string[] {
  const active = rows.filter((row) => row.status === "active");
  const related = rank(request, active, (row) => row.content).map((entry) => entry.item);
  const general = active.filter((row) => row.category === "preference" || row.category === "general");
  const picked: string[] = [];
  let used = 0;
  for (const row of new Set([...related, ...general])) {
    const tokens = estimateTokens(row.content) + 4;
    if (used + tokens > maxTokens || picked.length >= 25) break;
    used += tokens;
    picked.push(row.content);
  }
  return picked;
}

/** Full-text search over the user's own conversations. */
export async function searchConversations(userId: string, query: string, limit = 20): Promise<SearchHit[]> {
  const terms = uniqueTerms(query, 20);
  if (!terms.length) return [];
  const db = await getDb();
  const rows = await db
    .select({ id: messages.id, conversationId: messages.conversationId, title: conversations.title, role: messages.role, content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.userId, userId), arrayOverlaps(messages.terms, terms)))
    .orderBy(desc(messages.createdAt))
    .limit(400);
  return rank(query, rows, (row) => `${row.title} ${row.content}`)
    .slice(0, limit)
    .map(({ item }) => ({ conversationId: item.conversationId, title: item.title, messageId: item.id, role: item.role, excerpt: excerpt(item.content, query), createdAt: item.createdAt.toISOString() }));
}
