"use client";

import { Brain, Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf } from "@/client/api";
import { useApp, useFormat } from "@/client/app-context";
import { Page, PageSection } from "@/components/shell/page";
import { SearchResults } from "@/components/shell/search";
import { Badge, Button, Dialog, Empty, Field, IconButton, Input, Select, SettingRow, Spinner, Switch, Textarea, useConfirm } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { MemoryView } from "@/shared/types";

const CATEGORIES = ["general", "preference", "person", "work", "project", "place"] as const;
const categoryKey = (category: string) => `category_${category}` as TextKey;

export function MemoryPage() {
  const { t, settings, saveSettings } = useApp();
  const confirm = useConfirm();
  const { data, mutate } = useSWR<{ memories: MemoryView[] }>("/api/memories");
  const [editing, setEditing] = useState<MemoryView | "new" | null>(null);
  const [query, setQuery] = useState("");
  const saved = data?.memories.filter((memory) => memory.status === "active") ?? [];
  const proposed = data?.memories.filter((memory) => memory.status === "proposed") ?? [];

  const change = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await mutate();
      return true;
    } catch (error) {
      toast.error(messageOf(error));
      return false;
    }
  };
  const remove = (memory: MemoryView) => change(() => api(`/api/memories/${memory.id}`, { method: "DELETE" }));
  const removeAll = async () => {
    if (await confirm({ title: t("forgetAllTitle"), detail: t("forgetAllDetail"), confirm: t("forgetAll"), danger: true })) await change(() => api("/api/memories", { method: "DELETE" }));
  };
  return (
    <Page title={t("memory")} intro={t("memoryIntro")} actions={<Button size="sm" icon={Plus} onClick={() => setEditing("new")}>{t("add")}</Button>}>
      <div className="divide-y border-y">
        <SettingRow title={t("memoryOn")} detail={t("memoryOnDetail")}><Switch label={t("memoryOn")} checked={settings.memoryEnabled} onChange={(memoryEnabled) => saveSettings({ memoryEnabled })} /></SettingRow>
        <SettingRow title={t("memorySuggest")} detail={t("memorySuggestDetail")}><Switch label={t("memorySuggest")} disabled={!settings.memoryEnabled} checked={settings.memoryEnabled && settings.memorySuggestions} onChange={(memorySuggestions) => saveSettings({ memorySuggestions })} /></SettingRow>
      </div>
      {proposed.length > 0 && (
        <PageSection title={t("suggested")} detail={t("suggestedDetail")}>
          <ul className="space-y-2">
            {proposed.map((memory) => (
              <li key={memory.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-live bg-live-soft px-4 py-3">
                <p className="min-w-0 flex-1 basis-60 text-sm">{memory.content}</p>
                <div className="flex gap-2">
                  <Button size="sm" look="primary" icon={Check} onClick={() => change(() => api(`/api/memories/${memory.id}`, { method: "PATCH", body: { accept: true } }))}>{t("remember")}</Button>
                  <Button size="sm" look="quiet" onClick={() => remove(memory)}>{t("noThanks")}</Button>
                </div>
              </li>
            ))}
          </ul>
        </PageSection>
      )}
      <PageSection title={t("savedMemories")} actions={saved.length > 1 && <Button size="sm" look="danger" onClick={removeAll}>{t("forgetAll")}</Button>}>
        {!data ? <Spinner label={t("loading")} /> : saved.length === 0 ? <Empty icon={Brain} title={t("noMemories")}>{t("noMemoriesDetail")}</Empty> : (
          <ul className="divide-y border-y">{saved.map((memory) => <MemoryRow key={memory.id} memory={memory} onEdit={() => setEditing(memory)} onDelete={() => remove(memory)} />)}</ul>
        )}
      </PageSection>
      <PageSection title={t("searchTitle")} detail={t("searchDetail")}>
        <Input type="search" value={query} placeholder={t("searchPlaceholder")} aria-label={t("searchTitle")} onChange={(event) => setQuery(event.target.value)} />
        <SearchResults query={query} />
      </PageSection>
      {editing && <MemoryDialog memory={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSave={(body) => change(() => (editing === "new" ? api("/api/memories", { method: "POST", body }) : api(`/api/memories/${editing.id}`, { method: "PATCH", body })))} />}
    </Page>
  );
}

function MemoryRow({ memory, onEdit, onDelete }: { memory: MemoryView; onEdit(): void; onDelete(): void }) {
  const { t } = useApp();
  const format = useFormat();
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm [overflow-wrap:anywhere]">{memory.content}</p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-faint">{t(categoryKey(memory.category))} · {format.short(memory.updatedAt)}{memory.sensitive && <Badge tone="live">{t("sensitive")}</Badge>}</p>
      </div>
      <div className="flex"><IconButton icon={Pencil} label={t("edit")} onClick={onEdit} /><IconButton icon={Trash2} label={t("delete")} onClick={onDelete} /></div>
    </li>
  );
}

function MemoryDialog({ memory, onClose, onSave }: { memory: MemoryView | null; onClose(): void; onSave(body: { content: string; category: string }): Promise<boolean> }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    if (await onSave({ content: String(form.get("content")), category: String(form.get("category")) })) onClose();
    else setBusy(false);
  };
  return (
    <Dialog open title={t(memory ? "editMemory" : "addMemory")} onOpenChange={(open) => !open && onClose()} footer={<Button type="submit" form="memory-form" look="primary" busy={busy}>{t("save")}</Button>}>
      <form id="memory-form" onSubmit={submit} className="space-y-4">
        <Field label={t("whatToRemember")} hint={t("memoryHint")}>{(props) => <Textarea {...props} name="content" rows={3} required maxLength={500} defaultValue={memory?.content} />}</Field>
        <Field label={t("category")}>{(props) => <Select {...props} name="category" defaultValue={memory?.category ?? "general"}>{CATEGORIES.map((category) => <option key={category} value={category}>{t(categoryKey(category))}</option>)}</Select>}</Field>
      </form>
    </Dialog>
  );
}
