"use client";

import { FolderOpen, Trash2, Upload, Eye, Download } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf } from "@/client/api";
import { fileSize, useFormat, useT } from "@/client/app-context";
import { MAX_UPLOAD_BYTES, uploadFile } from "@/client/uploads";
import { downloadUrl, FileIcon, FilePreviewDialog, pagesOf } from "@/components/chat/files";
import { Page } from "@/components/shell/page";
import { Button, cn, Empty, IconButton, Spinner, useConfirm } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { FileOrigin, FileView } from "@/shared/types";

const FILTERS: Array<{ id: FileOrigin | "all"; text: TextKey }> = [{ id: "all", text: "filterAll" }, { id: "generated", text: "madeByMitra" }, { id: "upload", text: "uploadedByYou" }];

export function FilesPage() {
  const t = useT();
  const router = useRouter();
  const opened = useSearchParams().get("open");
  const { data, mutate } = useSWR<{ files: FileView[] }>("/api/files");
  const [filter, setFilter] = useState<FileOrigin | "all">("all");
  const [progress, setProgress] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const files = data?.files.filter((file) => file.status === "ready" && (filter === "all" || file.origin === filter));

  const upload = async (list: File[]) => {
    for (const file of list) {
      if (file.size > MAX_UPLOAD_BYTES || file.size === 0) {
        toast.error(t(file.size === 0 ? "fileEmpty" : "fileTooLarge", { name: file.name }));
        continue;
      }
      try {
        await uploadFile(file, setProgress);
        await mutate();
      } catch (error) {
        toast.error(`${file.name}: ${messageOf(error)}`);
      }
    }
    setProgress(null);
  };
  return (
    <Page title={t("files")} intro={t("filesIntro")} actions={
      <>
        <input ref={picker} type="file" multiple hidden onChange={(event) => {
          void upload([...(event.target.files ?? [])]);
          event.target.value = "";
        }} />
        <Button size="sm" icon={Upload} busy={progress !== null} onClick={() => picker.current?.click()}>{progress === null ? t("upload") : `${Math.round(progress * 100)}%`}</Button>
      </>
    }>
      <section>
        <div role="group" aria-label={t("filter")} className="mb-3 flex flex-wrap gap-1">
          {FILTERS.map((entry) => <button key={entry.id} type="button" aria-pressed={filter === entry.id} onClick={() => setFilter(entry.id)} className={cn("h-8 rounded-lg px-3 text-[13px] text-muted hover:bg-raise", filter === entry.id && "bg-raise font-medium text-ink")}>{t(entry.text)}</button>)}
        </div>
        {!files ? <Spinner label={t("loading")} /> : files.length === 0 ? <Empty icon={FolderOpen} title={t("noFiles")}>{t("noFilesDetail")}</Empty> : (
          <ul className="divide-y border-y">{files.map((file) => <FileRow key={file.id} file={file} onOpen={() => router.replace(`/files?open=${file.id}`)} onDeleted={() => void mutate()} />)}</ul>
        )}
      </section>
      {opened && <FilePreviewDialog key={opened} id={opened} onClose={() => router.replace("/files")} />}
    </Page>
  );
}

function FileRow({ file, onOpen, onDeleted }: { file: FileView; onOpen(): void; onDeleted(): void }) {
  const t = useT();
  const format = useFormat();
  const confirm = useConfirm();
  const remove = async () => {
    if (!(await confirm({ title: t("deleteFileTitle"), detail: t("deleteFileDetail", { name: file.name }), confirm: t("delete"), danger: true }))) return;
    try {
      await api(`/api/files/${file.id}`, { method: "DELETE" });
      onDeleted();
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <li className="flex items-center gap-3 py-2.5">
      <FileIcon name={file.name} className="size-[18px] shrink-0 text-faint" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={file.name}>{file.name}</p>
        <p className="truncate text-xs text-faint">
          {[fileSize(file.size), pagesOf(file) ? t("pages", { count: pagesOf(file) }) : null, format.short(file.createdAt), file.readable ? null : t("noTextInside")].filter(Boolean).join(" · ")}
          {file.conversationId && <> · <Link href={`/c/${file.conversationId}`} prefetch={false} className="underline underline-offset-2 hover:text-ink">{t("openChat")}</Link></>}
        </p>
      </div>
      <div className="flex">
        {file.readable && <IconButton icon={Eye} label={t("preview")} onClick={onOpen} />}
        <a href={downloadUrl(file)} download={file.name} aria-label={t("download")} title={t("download")} className="inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raise hover:text-ink"><Download className="size-[18px]" aria-hidden /></a>
        <IconButton icon={Trash2} label={t("delete")} onClick={remove} />
      </div>
    </li>
  );
}
