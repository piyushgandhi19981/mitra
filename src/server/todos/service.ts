import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { TodoStatus, TodoView } from "@/shared/types";
import { getDb } from "../db/client";
import { todos } from "../db/schema";
import { notFound } from "../errors";
import { newId } from "../ids";

/** The user's to-do list with due dates and reminders. */

export type TodoRow = typeof todos.$inferSelect;

const title = z.string().trim().min(1, "Give the task a name.").max(300);
const date = z.iso.datetime({ offset: true, message: "Use a full date and time." }).transform((value) => new Date(value)).nullable();
const fields = { title, notes: z.string().trim().max(4_000), priority: z.enum(["low", "normal", "high"]), dueAt: date, remindAt: date };

export const todoSchema = z.object({ ...fields, notes: fields.notes.default(""), priority: fields.priority.default("normal"), dueAt: date.default(null), remindAt: date.default(null) });
export const todoPatchSchema = z.object({ ...fields, status: z.enum(["open", "done"]), reminded: z.literal(true) }).partial();

export const todoView = (row: TodoRow): TodoView => ({
  id: row.id, title: row.title, notes: row.notes, status: row.status, priority: row.priority,
  dueAt: row.dueAt?.toISOString() ?? null, remindAt: row.remindedAt ? null : (row.remindAt?.toISOString() ?? null),
  completedAt: row.completedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
});

export async function listTodos(userId: string, status?: TodoStatus): Promise<TodoRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(todos)
    .where(and(eq(todos.userId, userId), status ? eq(todos.status, status) : undefined))
    .orderBy(asc(todos.status), sql`${todos.dueAt} asc nulls last`, desc(todos.createdAt))
    .limit(1_000);
}

export async function createTodos(userId: string, items: Array<z.output<typeof todoSchema>>): Promise<TodoRow[]> {
  const db = await getDb();
  return db.insert(todos).values(items.map((item) => ({ id: newId("todo"), userId, ...item }))).returning();
}

export async function getTodo(userId: string, id: string): Promise<TodoRow> {
  const db = await getDb();
  const [row] = await db.select().from(todos).where(and(eq(todos.id, id), eq(todos.userId, userId))).limit(1);
  if (!row) throw notFound("Task");
  return row;
}

export async function updateTodo(userId: string, id: string, patch: z.output<typeof todoPatchSchema>): Promise<TodoRow> {
  const { reminded, ...values } = patch;
  const db = await getDb();
  const [row] = await db
    .update(todos)
    .set({
      ...values,
      ...(values.status ? { completedAt: values.status === "done" ? new Date() : null } : {}),
      // A new reminder time means the user has not been reminded about it yet.
      ...(values.remindAt !== undefined ? { remindedAt: null } : {}),
      ...(reminded ? { remindedAt: new Date() } : {}),
      updatedAt: new Date(),
    })
    // Only the first of several open tabs may claim a reminder.
    .where(and(eq(todos.id, id), eq(todos.userId, userId), reminded ? isNull(todos.remindedAt) : undefined))
    .returning();
  if (!row) throw notFound("Task");
  return row;
}

export async function deleteTodo(userId: string, id: string): Promise<void> {
  await getTodo(userId, id);
  const db = await getDb();
  await db.delete(todos).where(and(eq(todos.id, id), eq(todos.userId, userId)));
}

/** Calendar file, so reminders also reach the user's phone or calendar when Mitra is closed. */
export function toCalendar(rows: TodoRow[]): string {
  const stamp = (value: Date) => value.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const escape = (text: string) => text.replace(/[\\;,]/g, (character) => `\\${character}`).replace(/\r?\n/g, "\\n");
  const events = rows.flatMap((row) => {
    const start = row.dueAt ?? row.remindAt;
    if (!start) return [];
    const minutes = row.remindAt ? Math.max(0, Math.round((start.getTime() - row.remindAt.getTime()) / 60_000)) : 30;
    return [
      "BEGIN:VEVENT", `UID:${row.id}@mitra`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 30 * 60_000))}`,
      `SUMMARY:${escape(row.title)}`, ...(row.notes ? [`DESCRIPTION:${escape(row.notes)}`] : []),
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(row.title)}`, `TRIGGER:-PT${minutes}M`, "END:VALARM", "END:VEVENT",
    ];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mitra//Tasks//EN", ...events, "END:VCALENDAR", ""].map(foldLine).join("\r\n");
}

/** The calendar format limits lines to 75 bytes. Longer ones continue after a space. */
function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  for (const character of line) {
    if (Buffer.byteLength(current + character) > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
    }
    current += character;
  }
  return [...parts, current].join("\r\n ");
}
