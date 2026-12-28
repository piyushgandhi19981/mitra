import { useState } from "react";
import { Pressable, View } from "react-native";
import type { TodoView } from "@shared/types";
import { confirm, notify } from "@/components/feedback";
import { List } from "@/components/list";
import { Button, Empty, Field, Header, Icon, IconButton, Txt } from "@/components/ui";
import { api } from "@/lib/api";
import { messageOf, useFormat, useT } from "@/lib/i18n";
import { useLoad } from "@/lib/load";
import { useColors } from "@/lib/theme";

export default function Tasks() {
  const t = useT();
  const tasks = useLoad<{ todos: TodoView[] }>("/api/todos");
  const [title, setTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const all = tasks.data?.todos ?? [];
  const items = [...all.filter((task) => task.status === "open"), ...all.filter((task) => task.status === "done")];

  const add = async () => {
    if (!title.trim() || adding) return;
    setAdding(true);
    try {
      const task = await api<TodoView>("/api/todos", { method: "POST", body: { title: title.trim() } });
      tasks.change(({ todos }) => ({ todos: [task, ...todos] }));
      setTitle("");
    } catch (error) {
      notify(messageOf(t, error));
    } finally {
      setAdding(false);
    }
  };

  /** Shows the change at once and takes it back when the server refuses. */
  const tick = async (task: TodoView) => {
    const show = (next: TodoView) => tasks.change(({ todos }) => ({ todos: todos.map((entry) => (entry.id === next.id ? next : entry)) }));
    const status = task.status === "open" ? "done" : "open";
    show({ ...task, status });
    try {
      show(await api<TodoView>(`/api/todos/${task.id}`, { method: "PATCH", body: { status } }));
    } catch (error) {
      show(task);
      notify(messageOf(t, error));
    }
  };

  const remove = async (task: TodoView) => {
    if (!(await confirm({ title: t("deleteTaskTitle"), detail: t("deleteTaskDetail", { name: task.title }), confirm: t("delete"), danger: true }))) return;
    try {
      await api(`/api/todos/${task.id}`, { method: "DELETE" });
      tasks.change(({ todos }) => ({ todos: todos.filter((entry) => entry.id !== task.id) }));
    } catch (error) {
      notify(messageOf(t, error));
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title={t("tasks")} />
      <List
        source={tasks}
        items={items}
        top={
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 4 }}>
            <Field label={t("addTask")} placeholder={t("addTaskPlaceholder")} value={title} onChangeText={setTitle} maxLength={200} returnKeyType="done" onSubmitEditing={add} style={{ flex: 1, minWidth: 0 }} />
            <Button look="primary" title={t("add")} busy={adding} disabled={!title.trim()} onPress={add} />
          </View>
        }
        empty={<Empty icon="check-circle" title={t("noTasks")}>{t("noTasksDetail")}</Empty>}
        renderItem={(task) => <Task task={task} onTick={() => tick(task)} onDelete={() => remove(task)} />}
      />
    </View>
  );
}

function Task({ task, onTick, onDelete }: { task: TodoView; onTick(): void; onDelete(): void }) {
  const c = useColors();
  const t = useT();
  const format = useFormat();
  const [shownAt] = useState(() => Date.now());
  const done = task.status === "done";
  const late = !done && task.dueAt !== null && Date.parse(task.dueAt) < shownAt;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderRadius: 12, backgroundColor: c.side, paddingRight: 2 }}>
      <Pressable accessibilityRole="checkbox" aria-checked={done} accessibilityLabel={task.title} onPress={onTick} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingLeft: 13, paddingVertical: 9 }}>
        <View style={{ width: 22, height: 22, borderRadius: 7, borderWidth: done ? 0 : 1.5, borderColor: c.lineStrong, backgroundColor: done ? c.good : c.canvas, alignItems: "center", justifyContent: "center" }}>{done && <Icon name="check" size={15} tone="canvas" />}</View>
        <View style={{ flex: 1 }}>
          <Txt tone={done ? "faint" : "ink"} style={done && { textDecorationLine: "line-through" }}>{task.title}</Txt>
          {task.dueAt && !done ? <Txt size={13} tone={late ? "bad" : "faint"}>{t("due", { time: format.full(task.dueAt) })}</Txt> : null}
        </View>
      </Pressable>
      <IconButton icon="trash-2" size={17} tone="faint" label={`${t("delete")}: ${task.title}`} onPress={onDelete} />
    </View>
  );
}
