"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api } from "@/client/api";
import { useT } from "@/client/app-context";
import type { TodoView } from "@/shared/types";

/** Free hosting has no timers, so reminders ring while Mitra is open in a tab or installed as an app. */
export function Reminders() {
  const t = useT();
  const { data, mutate } = useSWR<{ todos: TodoView[] }>("/api/todos", { refreshInterval: 60_000 });
  useEffect(() => {
    const waiting = (data?.todos ?? []).filter((todo) => todo.status === "open" && todo.remindAt);
    if (!waiting.length) return;
    const ring = async (todo: TodoView) => {
      // The server accepts this once, so two open tabs do not both ring.
      await api(`/api/todos/${todo.id}`, { method: "PATCH", body: { reminded: true } });
      toast(todo.title, { description: t("reminder"), duration: 20_000 });
      if ("Notification" in window && Notification.permission === "granted") new Notification(todo.title, { body: t("reminder"), icon: "/icons/icon-192.png", tag: todo.id });
      await mutate();
    };
    const timers = waiting.map((todo) => {
      const wait = Date.parse(todo.remindAt!) - Date.now();
      return wait > 3_600_000 ? undefined : setTimeout(() => void ring(todo).catch(() => undefined), Math.max(0, wait));
    });
    return () => timers.forEach(clearTimeout);
  }, [data, mutate, t]);
  return null;
}
