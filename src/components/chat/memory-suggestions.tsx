"use client";

import { Brain } from "lucide-react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf } from "@/client/api";
import { useT } from "@/client/app-context";
import { Button } from "@/components/ui";
import type { MemoryView } from "@/shared/types";

/** Things Mitra would like to remember. Nothing is saved until the user agrees. */
export function MemorySuggestions() {
  const t = useT();
  const { data, mutate } = useSWR<{ memories: MemoryView[] }>("/api/memories");
  const open = data?.memories.filter((memory) => memory.status === "proposed") ?? [];
  if (!open.length) return null;
  const answer = async (memory: MemoryView, keep: boolean) => {
    try {
      await api(`/api/memories/${memory.id}`, keep ? { method: "PATCH", body: { accept: true } } : { method: "DELETE" });
      await mutate();
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <ul className="space-y-2">
      {open.map((memory) => (
        <li key={memory.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3">
          <Brain className="size-4 shrink-0 text-faint" aria-hidden />
          <p className="min-w-0 flex-1 basis-56 text-sm"><span className="text-faint">{t("mayRemember")} </span>{memory.content}</p>
          <div className="flex gap-2">
            <Button size="sm" look="primary" onClick={() => answer(memory, true)}>{t("remember")}</Button>
            <Button size="sm" look="quiet" onClick={() => answer(memory, false)}>{t("noThanks")}</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
