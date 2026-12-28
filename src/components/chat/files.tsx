"use client";

import { Download, Eye, File, FileCode2, FileSpreadsheet, FileText, Image as ImageIcon, Presentation, type LucideIcon } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { isMissing, messageOf } from "@/client/api";
import { fileSize, useT } from "@/client/app-context";
import { buttonClass, Dialog, IconButton, Notice, Spinner } from "@/components/ui";
import type { FilePreview, FileView } from "@/shared/types";

const ICONS: Array<[LucideIcon, string[]]> = [
  [FileSpreadsheet, ["xlsx", "csv", "tsv"]],
  [Presentation, ["pptx"]],
  [FileText, ["pdf", "docx", "txt", "md", "html", "htm"]],
  [ImageIcon, ["png", "jpg", "jpeg", "webp", "gif"]],
  [FileCode2, ["js", "ts", "tsx", "jsx", "py", "java", "json", "go", "rs", "c", "cpp", "sql"]],
];
const ICON_OF: Record<string, LucideIcon> = Object.fromEntries(ICONS.flatMap(([icon, extensions]) => extensions.map((extension) => [extension, icon])));

export function FileIcon({ name, className }: { name: string; className?: string }) {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = ICON_OF[extension] ?? File;
  return <Icon className={className} aria-hidden />;
}

/** Sheets and pictures have no pages worth mentioning. */
export const pagesOf = (file: FileView) => (/\.(pdf|docx|pptx)$/i.test(file.name) ? (file.pages ?? 0) : 0);

export const downloadUrl = (file: Pick<FileView, "id">) => `/api/files/${file.id}/download`;

const kindOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toUpperCase() : "");

/** A finished file the user can open or download. */
export function FileCard({ file }: { file: FileView }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-canvas p-2.5 ps-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-raise"><FileIcon name={file.name} className="size-[18px] text-muted" /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={file.name}>{file.name}</p>
        <p className="text-xs text-faint">{[kindOf(file.name), fileSize(file.size), pagesOf(file) ? t("pages", { count: pagesOf(file) }) : null].filter(Boolean).join(" · ")}</p>
      </div>
      {file.readable && <IconButton icon={Eye} label={t("preview")} onClick={() => setOpen(true)} />}
      <a href={downloadUrl(file)} download={file.name} className={buttonClass("outline", "sm")}>
        <Download className="size-4" aria-hidden />
        <span className="max-sm:sr-only">{t("download")}</span>
      </a>
      {open && <FilePreviewDialog id={file.id} name={file.name} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function FilePreviewDialog({ id, name, onClose }: { id: string; name?: string; onClose(): void }) {
  const t = useT();
  const { data, error } = useSWR<{ file: FileView; preview: FilePreview }>(`/api/files/${id}`);
  return (
    <Dialog
      open
      wide
      onOpenChange={(open) => !open && onClose()}
      title={data?.file.name ?? name ?? t("preview")}
      description={t("previewNote")}
      footer={data && <a href={downloadUrl(data.file)} download={data.file.name} className={buttonClass("primary")}><Download className="size-4" aria-hidden />{t("download")}</a>}
    >
      {error && !data ? <Notice tone="bad">{isMissing(error) ? t("fileGone") : messageOf(error)}</Notice> : !data ? <Spinner label={t("loading")} /> : (
        <div className="space-y-3">
          {data.file.warnings.map((warning) => <Notice key={warning} tone="live">{warning}</Notice>)}
          {data.preview.text ? (
            <pre className="font-sans text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{data.preview.text}</pre>
          ) : (
            <p className="py-8 text-center text-sm text-faint">{t("noPreview")}</p>
          )}
          {data.preview.more && <p className="text-sm text-faint">{t("previewMore")}</p>}
        </div>
      )}
    </Dialog>
  );
}
