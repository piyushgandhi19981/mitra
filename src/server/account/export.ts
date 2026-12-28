import "server-only";
import { asc, eq } from "drizzle-orm";
import { zipSync, strToU8, type Zippable } from "fflate";
import type { UserRow } from "../auth/sessions";
import { getDb } from "../db/client";
import { auditLogs, conversations, files, memories, messages, runs, todos } from "../db/schema";
import { readBytes } from "../files/service";
import { settingsOf } from "../settings/service";

/** Everything the user has in Mitra as one ZIP file. Saved keys are left out on purpose. */

/** Memory is limited on free hosting, so very large collections of files are listed but not included. */
const MAX_FILE_BYTES = 120_000_000;

export async function exportAccount(user: UserRow): Promise<Uint8Array> {
  const db = await getDb();
  const [chats, texts, work, notes, tasks, documents, activity] = await Promise.all([
    db.select().from(conversations).where(eq(conversations.userId, user.id)).orderBy(asc(conversations.createdAt)),
    db.select().from(messages).where(eq(messages.userId, user.id)).orderBy(asc(messages.createdAt)),
    db.select().from(runs).where(eq(runs.userId, user.id)).orderBy(asc(runs.createdAt)),
    db.select().from(memories).where(eq(memories.userId, user.id)),
    db.select().from(todos).where(eq(todos.userId, user.id)),
    db.select().from(files).where(eq(files.userId, user.id)).orderBy(asc(files.createdAt)),
    db.select().from(auditLogs).where(eq(auditLogs.userId, user.id)).orderBy(asc(auditLogs.createdAt)),
  ]);
  const archive: Zippable = {};
  const add = (name: string, value: unknown) => {
    archive[name] = [strToU8(typeof value === "string" ? value : JSON.stringify(value, null, 2)), { level: 6 }];
  };
  add("account.json", { name: user.name, email: user.email, createdAt: user.createdAt, settings: settingsOf(user) });
  add("conversations.json", chats.map((chat) => ({
    title: chat.title, createdAt: chat.createdAt,
    messages: texts.filter((message) => message.conversationId === chat.id).map(({ role, content, sources, createdAt }) => ({ role, content, sources, createdAt })),
  })));
  add("tasks-by-mitra.json", work.map(({ goal, status, provider, model, inputTokens, outputTokens, activeMs, createdAt, finishedAt }) => ({ goal, status, provider, model, inputTokens, outputTokens, activeMs, createdAt, finishedAt })));
  add("memories.json", notes.map(({ content, category, status, createdAt }) => ({ content, category, status, createdAt })));
  add("todo-list.json", tasks.map(({ title, notes: text, status, priority, dueAt, remindAt, createdAt }) => ({ title, notes: text, status, priority, dueAt, remindAt, createdAt })));
  add("security-log.json", activity.map(({ event, detail, createdAt }) => ({ event, detail, createdAt })));

  let used = 0;
  const skipped: string[] = [];
  for (const [index, file] of documents.filter((entry) => entry.status === "ready").entries()) {
    if (used + file.size > MAX_FILE_BYTES) {
      skipped.push(file.name);
      continue;
    }
    used += file.size;
    // The number keeps files with the same name apart.
    archive[`files/${String(index + 1).padStart(3, "0")}-${file.name}`] = [new Uint8Array(await readBytes(file.id)), { level: 0 }];
  }
  add("README.txt", [
    "Your data from Mitra.",
    "Saved keys and passwords are not included.",
    ...(skipped.length ? ["", "These files did not fit. Please download them one by one:", ...skipped] : []),
  ].join("\n"));
  return zipSync(archive);
}
