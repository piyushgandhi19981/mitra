"use client";

import { AlarmClock, BellRing, CalendarDays, CalendarPlus, Check, ListTodo, Plus, Trash2 } from "lucide-react";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf, request, saveAs } from "@/client/api";
import { useFormat, useT } from "@/client/app-context";
import { Page, PageSection } from "@/components/shell/page";
import { Badge, Button, cn, Dialog, Empty, Field, IconButton, Input, Notice, Select, Spinner, Textarea, useConfirm } from "@/components/ui";
import type { TodoPriority, TodoView } from "@/shared/types";

/** `<input type="datetime-local">` works in the device's own time without a zone. */
const toField = (iso: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromField = (value: FormDataEntryValue | null) => (value ? new Date(String(value)).toISOString() : null);

export function TasksPage() {
  const t = useT();
  const confirm = useConfirm();
  const { data, mutate } = useSWR<{ todos: TodoView[] }>("/api/todos");
  const [editing, setEditing] = useState<TodoView | null>(null);
  const [quick, setQuick] = useState("");
  const [now] = useState(() => Date.now());
  const open = data?.todos.filter((todo) => todo.status === "open") ?? [];
  const done = data?.todos.filter((todo) => todo.status === "done") ?? [];

  const change = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await mutate();
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    const title = quick.trim();
    if (!title) return;
    setQuick("");
    void change(() => api("/api/todos", { method: "POST", body: { title } }));
  };
  const toggle = (todo: TodoView) => change(() => api(`/api/todos/${todo.id}`, { method: "PATCH", body: { status: todo.status === "open" ? "done" : "open" } }));
  const remove = async (todo: TodoView) => {
    if (await confirm({ title: t("deleteTaskTitle"), detail: todo.title, confirm: t("delete"), danger: true })) await change(() => api(`/api/todos/${todo.id}`, { method: "DELETE" }));
  };
  const calendar = async () => {
    try {
      await saveAs(await request("/api/todos/calendar"), "mitra-tasks.ics");
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const list = (todos: TodoView[]) => (
    <ul className="divide-y border-y">
      {todos.map((todo) => <TaskRow key={todo.id} todo={todo} late={todo.status === "open" && todo.dueAt !== null && Date.parse(todo.dueAt) < now} onToggle={() => toggle(todo)} onEdit={() => setEditing(todo)} onDelete={() => remove(todo)} />)}
    </ul>
  );
  return (
    <Page title={t("tasks")} intro={t("tasksIntro")} actions={open.some((todo) => todo.dueAt || todo.remindAt) && <Button size="sm" look="quiet" icon={CalendarPlus} onClick={calendar}><span className="max-sm:sr-only">{t("addToCalendar")}</span></Button>}>
      <form onSubmit={add} className="flex gap-2">
        <Input value={quick} maxLength={300} aria-label={t("addTask")} placeholder={t("addTaskPlaceholder")} onChange={(event) => setQuick(event.target.value)} />
        <Button type="submit" look="primary" icon={Plus} disabled={!quick.trim()}>{t("add")}</Button>
      </form>
      <NotificationNotice needed={open.some((todo) => todo.remindAt)} />
      {!data ? <Spinner label={t("loading")} /> : open.length ? list(open) : <Empty icon={ListTodo} title={t("noTasks")}>{t("noTasksDetail")}</Empty>}
      {done.length > 0 && <PageSection title={t("doneTasks")}>{list(done.slice(0, 50))}</PageSection>}
      {editing && <TaskDialog todo={editing} onClose={() => setEditing(null)} onSave={(body) => change(() => api(`/api/todos/${editing.id}`, { method: "PATCH", body }))} />}
    </Page>
  );
}

function TaskRow({ todo, late, onToggle, onEdit, onDelete }: { todo: TodoView; late: boolean; onToggle(): void; onEdit(): void; onDelete(): void }) {
  const t = useT();
  const format = useFormat();
  const done = todo.status === "done";
  return (
    <li className="group flex items-start gap-3 py-2.5">
      <button type="button" role="checkbox" aria-checked={done} aria-label={todo.title} onClick={onToggle} className={cn("mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-line-strong", done ? "border-good bg-good text-canvas" : "hover:border-good")}>{done && <Check className="size-3.5" strokeWidth={3} aria-hidden />}</button>
      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-start">
        <span className={cn("block text-sm [overflow-wrap:anywhere]", done && "text-faint line-through")}>{todo.title}</span>
        {(todo.dueAt || todo.remindAt || todo.notes) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-faint">
            {todo.dueAt && <span className={cn("inline-flex items-center gap-1", late && "text-bad")}><CalendarDays className="size-3.5" aria-hidden />{format.full(todo.dueAt)}{late && ` (${t("late")})`}</span>}
            {todo.remindAt && <span className="inline-flex items-center gap-1"><AlarmClock className="size-3.5" aria-hidden />{format.full(todo.remindAt)}</span>}
            {todo.notes && <span className="max-w-72 truncate">{todo.notes}</span>}
          </span>
        )}
      </button>
      {todo.priority === "high" && !done && <Badge tone="live">{t("priorityHigh")}</Badge>}
      <IconButton icon={Trash2} label={t("delete")} onClick={onDelete} className="-my-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" />
    </li>
  );
}

function TaskDialog({ todo, onClose, onSave }: { todo: TodoView; onClose(): void; onSave(body: Partial<TodoView>): Promise<void> }) {
  const t = useT();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [dueAt, remindAt] = [fromField(form.get("due")), fromField(form.get("remind"))];
    const same = (a: string | null, b: string | null) => (a ? Date.parse(a) : 0) === (b ? Date.parse(b) : 0);
    void onSave({
      title: String(form.get("title")), notes: String(form.get("notes")), priority: String(form.get("priority")) as TodoPriority, dueAt,
      // An unchanged reminder that already rang must not ring again.
      ...(same(remindAt, todo.remindAt && fromField(toField(todo.remindAt))) ? {} : { remindAt }),
    });
    onClose();
  };
  return (
    <Dialog open title={t("editTask")} onOpenChange={(open) => !open && onClose()} footer={<Button type="submit" form="task-form" look="primary">{t("save")}</Button>}>
      <form id="task-form" onSubmit={submit} className="space-y-4">
        <Field label={t("title")}>{(props) => <Input {...props} name="title" required maxLength={300} defaultValue={todo.title} />}</Field>
        <Field label={t("notes")}>{(props) => <Textarea {...props} name="notes" rows={3} maxLength={4_000} defaultValue={todo.notes} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("dueDate")}>{(props) => <Input {...props} name="due" type="datetime-local" defaultValue={toField(todo.dueAt)} />}</Field>
          <Field label={t("remindMe")}>{(props) => <Input {...props} name="remind" type="datetime-local" defaultValue={toField(todo.remindAt)} />}</Field>
        </div>
        <Field label={t("priority")}>{(props) => (
          <Select {...props} name="priority" defaultValue={todo.priority}>
            <option value="low">{t("priorityLow")}</option>
            <option value="normal">{t("priorityNormal")}</option>
            <option value="high">{t("priorityHigh")}</option>
          </Select>
        )}</Field>
      </form>
    </Dialog>
  );
}

const nothing = () => () => undefined;

function NotificationNotice({ needed }: { needed: boolean }) {
  const t = useT();
  const allowed = useSyncExternalStore(nothing, () => ("Notification" in window ? Notification.permission : "denied"), () => "denied");
  const [answered, setAnswered] = useState(false);
  if (!needed) return null;
  return (
    <Notice icon={BellRing} action={allowed === "default" && !answered && <Button size="sm" onClick={() => void Notification.requestPermission().then(() => setAnswered(true))}>{t("allowNotifications")}</Button>}>{t("reminderNote")}</Notice>
  );
}
