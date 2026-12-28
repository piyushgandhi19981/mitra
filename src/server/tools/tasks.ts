import "server-only";
import { z } from "zod";
import { fromLocal, toLocal } from "../text/dates";
import { createTodos, deleteTodo, getTodo, listTodos, type TodoRow, updateTodo } from "../todos/service";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** The user's to-do list. */

const priority = z.enum(["low", "normal", "high"]);
const localTime = z.string().trim().max(40).refine((value) => fromLocal(value, "UTC") !== null, "Use YYYY-MM-DDTHH:MM in the user's local time");
const taskId = z.string().trim().min(3).max(60);

const toDate = (value: string | null | undefined, context: ToolContext) => (value ? fromLocal(value, context.timezone) : null);

function describe(row: TodoRow, timezone: string): string {
  const facts = [
    `id: ${row.id}`,
    row.status === "done" && "done",
    row.priority !== "normal" && `${row.priority} priority`,
    row.dueAt && `due ${toLocal(row.dueAt, timezone)}`,
    row.remindAt && !row.remindedAt && `reminder ${toLocal(row.remindAt, timezone)}`,
  ];
  return `- ${row.title} (${facts.filter(Boolean).join(", ")})${row.notes ? `\n  ${row.notes}` : ""}`;
}

const list = defineTool({
  name: "list_tasks",
  title: "Tasks",
  group: "tasks",
  description: "Show the user's to-do list with ids, due dates and reminders.",
  input: z.object({ status: z.enum(["open", "done"]).default("open") }),
  risk: "read",
  repeatable: true,
  async run(input, context) {
    const rows = (await listTodos(context.userId, input.status)).slice(0, 100);
    return { text: rows.length ? rows.map((row) => describe(row, context.timezone)).join("\n") : "There are no tasks.", summary: `${rows.length} ${input.status === "open" ? "open" : "finished"} task${rows.length === 1 ? "" : "s"}` };
  },
});

const create = defineTool({
  name: "create_tasks",
  title: "New tasks",
  group: "tasks",
  description: "Add one or more tasks to the user's to-do list, with due dates and reminders if the user gave a time.",
  input: z.object({
    tasks: z.array(z.object({
      title: z.string().trim().min(1).max(300),
      notes: z.string().trim().max(2_000).default(""),
      priority: priority.default("normal"),
      due: localTime.nullish().describe("Local time, e.g. 2027-01-05T18:00"),
      remind_at: localTime.nullish().describe("Local time for the reminder"),
    })).min(1).max(30),
  }),
  risk: "write",
  repeatable: false,
  async run(input, context) {
    const rows = await createTodos(context.userId, input.tasks.map((task) => ({ title: task.title, notes: task.notes, priority: task.priority, dueAt: toDate(task.due, context), remindAt: toDate(task.remind_at, context) })));
    return { text: `Added:\n${rows.map((row) => describe(row, context.timezone)).join("\n")}\nReminders appear while Mitra is open. The Tasks page can also export them to a calendar.`, summary: `${rows.length} task${rows.length === 1 ? "" : "s"} added` };
  },
});

const update = defineTool({
  name: "update_task",
  title: "Task",
  group: "tasks",
  description: "Change a task, mark it as done or open it again.",
  input: z.object({
    task_id: taskId,
    title: z.string().trim().min(1).max(300).optional(),
    notes: z.string().trim().max(2_000).optional(),
    status: z.enum(["open", "done"]).optional(),
    priority: priority.optional(),
    due: localTime.nullish().describe("Local time; null removes it"),
    remind_at: localTime.nullish(),
  }),
  risk: "write",
  repeatable: true,
  async run(input, context) {
    const row = await updateTodo(context.userId, input.task_id, {
      title: input.title, notes: input.notes, status: input.status, priority: input.priority,
      ...(input.due !== undefined ? { dueAt: toDate(input.due, context) } : {}),
      ...(input.remind_at !== undefined ? { remindAt: toDate(input.remind_at, context) } : {}),
    });
    return { text: `Updated:\n${describe(row, context.timezone)}`, summary: row.title };
  },
});

const remove = defineTool({
  name: "delete_task",
  title: "Delete task",
  group: "tasks",
  description: "Delete a task for good. Prefer marking it as done. The user confirms it first.",
  input: z.object({ task_id: taskId }),
  risk: "consequential",
  repeatable: false,
  async approval(input, context) {
    const row = await getTodo(context.userId, input.task_id);
    return { title: `Delete the task “${row.title}”`, reason: "This removes the task for good.", details: [{ label: "Task", value: row.title }] };
  },
  async run(input, context) {
    const row = await getTodo(context.userId, input.task_id);
    await deleteTodo(context.userId, row.id);
    return { text: `Deleted "${row.title}".`, summary: `Deleted ${row.title}` };
  },
});

export const taskTools: ToolDefinition[] = [list, create, update, remove];
