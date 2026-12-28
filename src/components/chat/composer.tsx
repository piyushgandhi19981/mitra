"use client";

import { ArrowUp, ChevronDown, FileWarning, ListChecks, Loader2, Paperclip, Square, X, Zap, Sparkles, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { api, messageOf } from "@/client/api";
import { useApp, useT } from "@/client/app-context";
import { MAX_UPLOAD_BYTES, uploadFile } from "@/client/uploads";
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { ConversationView, FileView, MessageView, RunMode, RunView } from "@/shared/types";
import { FileIcon } from "./files";
import { ModelPicker } from "./model-picker";
import { controlRun, isActive } from "./run-parts";

export interface Started {
  conversation: ConversationView;
  message: MessageView;
  runId: string;
}

interface Attachment {
  key: string;
  name: string;
  progress: number;
  file?: FileView;
  error?: string;
  cancel?: AbortController;
}

const MODES: Array<{ id: RunMode; icon: LucideIcon; title: TextKey; detail: TextKey }> = [
  { id: "auto", icon: Sparkles, title: "modeAuto", detail: "modeAutoDetail" },
  { id: "chat", icon: Zap, title: "modeChat", detail: "modeChatDetail" },
  { id: "task", icon: ListChecks, title: "modeTask", detail: "modeTaskDetail" },
];
const MAX_FILES = 10;

/** Unsent text survives a look at another page. */
const drafts = new Map<string, string>();

interface ComposerProps {
  conversationId?: string;
  run?: RunView | null;
  /** Text to start with, for example from an example task. */
  text?: string;
  files?: FileView[];
  onStarted(result: Started): void;
  tall?: boolean;
}

export function Composer({ conversationId, run, text: given, files: givenFiles, onStarted, tall }: ComposerProps) {
  const t = useT();
  const { settings } = useApp();
  const slot = conversationId ?? "new";
  const [text, setText] = useState(() => given ?? drafts.get(slot) ?? "");
  const [mode, setMode] = useState<RunMode>("auto");
  const [model, setModel] = useState(settings.defaultModel);
  const [attachments, setAttachments] = useState<Attachment[]>(() => (givenFiles ?? []).map((file) => ({ key: file.id, name: file.name, progress: 1, file })));
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const busy = run ? isActive(run) : false;
  const uploading = attachments.some((entry) => !entry.file && !entry.error);
  const ready = text.trim().length > 0 && !uploading && !sending && !busy;

  // Grow with the text, up to a limit.
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 280)}px`;
  }, [text]);

  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) field.current?.focus();
  }, []);

  const change = (value: string) => {
    setText(value);
    drafts.set(slot, value);
  };

  const attach = useCallback((list: Iterable<File>) => {
    for (const file of list) {
      const key = crypto.randomUUID();
      if (file.size > MAX_UPLOAD_BYTES || file.size === 0) {
        toast.error(t(file.size === 0 ? "fileEmpty" : "fileTooLarge", { name: file.name }));
        continue;
      }
      const cancel = new AbortController();
      const update = (patch: Partial<Attachment>) => setAttachments((current) => current.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)));
      setAttachments((current) => (current.length >= MAX_FILES ? current : [...current, { key, name: file.name, progress: 0, cancel }]));
      uploadFile(file, (progress) => update({ progress }), cancel.signal).then(
        (ready) => update({ file: ready, progress: 1 }),
        (error: unknown) => {
          if (!cancel.signal.aborted) update({ error: messageOf(error) });
        },
      );
    }
  }, [t]);

  const send = async () => {
    if (!ready) return;
    setSending(true);
    try {
      const result = await api<Started>("/api/chat", {
        method: "POST",
        body: { conversationId, message: text.trim(), fileIds: attachments.flatMap((entry) => (entry.file ? [entry.file.id] : [])), mode, model },
      });
      setText("");
      drafts.delete(slot);
      setAttachments([]);
      setMode("auto");
      onStarted(result);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // While a Hindi keyboard is composing a word, Enter confirms the word and must not send.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    void send();
  };
  const onPaste = (event: ClipboardEvent) => {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    attach(event.clipboardData.files);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    attach(event.dataTransfer.files);
  };
  const chosen = MODES.find((entry) => entry.id === mode)!;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn("rounded-2xl border border-line-strong bg-canvas transition-colors focus-within:border-ink/50", dragging && "border-live bg-live-soft")}
    >
      {attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3 pt-3">
          {attachments.map((entry) => <AttachmentChip key={entry.key} entry={entry} onRemove={() => {
            entry.cancel?.abort();
            setAttachments((current) => current.filter((other) => other.key !== entry.key));
          }} />)}
        </ul>
      )}
      <textarea
        ref={field}
        value={text}
        rows={tall ? 3 : 1}
        maxLength={20_000}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        aria-label={t("composerLabel")}
        placeholder={busy ? t("composerBusy") : t(conversationId ? "composerFollowUp" : "composerNew")}
        className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-base leading-relaxed outline-none sm:text-[15px]"
      />
      <div className="flex items-center gap-0.5 px-2 pb-2">
        <input ref={picker} type="file" multiple hidden onChange={(event) => {
          attach(event.target.files ?? []);
          event.target.value = "";
        }} />
        <IconButton icon={Paperclip} label={t("attach")} onClick={() => picker.current?.click()} />
        <Menu>
          <MenuTrigger className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-raise hover:text-ink" aria-label={t("chooseMode")}>
            <chosen.icon className="size-3.5" aria-hidden />
            {t(chosen.title)}
            <ChevronDown className="size-3.5" aria-hidden />
          </MenuTrigger>
          <MenuContent className="w-72">
            {MODES.map((entry) => (
              <MenuItem key={entry.id} onSelect={() => setMode(entry.id)} className={cn("items-start", entry.id === mode && "bg-raise")}>
                <entry.icon className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
                <span>
                  <span className="block font-medium">{t(entry.title)}</span>
                  <span className="block text-xs leading-snug text-faint">{t(entry.detail)}</span>
                </span>
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        <ModelPicker value={model} onChange={setModel} />
        <div className="ms-auto flex gap-1.5">
          {busy && run && run.steps.length === 0 ? (
            <IconButton icon={Square} look="outline" label={t("stop")} onClick={() => controlRun(run, "cancel")} />
          ) : (
            <button type="submit" disabled={!ready} aria-label={t("send")} className="inline-flex size-9 items-center justify-center rounded-lg bg-ink text-canvas transition-opacity disabled:opacity-30">
              {sending ? <Loader2 className="size-[18px] animate-spin" aria-hidden /> : <ArrowUp className="size-[18px]" aria-hidden />}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

function AttachmentChip({ entry, onRemove }: { entry: Attachment; onRemove(): void }) {
  const t = useT();
  return (
    <li className={cn("relative flex max-w-full items-center gap-2 overflow-hidden rounded-lg border py-1.5 ps-2.5 pe-1 text-[13px]", entry.error && "border-bad/40 bg-bad-soft")}>
      {entry.error ? <FileWarning className="size-4 shrink-0 text-bad" aria-hidden /> : <FileIcon name={entry.name} className="size-4 shrink-0 text-faint" />}
      <span className="min-w-0">
        <span className="block max-w-56 truncate">{entry.name}</span>
        {entry.error && <span className="block max-w-72 text-xs text-bad">{entry.error}</span>}
        {entry.file && !entry.file.readable && !entry.file.mime.startsWith("image/") && <span className="block text-xs text-live-ink">{t("notReadable")}</span>}
      </span>
      <button type="button" aria-label={t("removeFile", { name: entry.name })} onClick={onRemove} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-raise hover:text-ink"><X className="size-4" aria-hidden /></button>
      {!entry.file && !entry.error && <span className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-live transition-transform" style={{ transform: `scaleX(${entry.progress})` }} />}
    </li>
  );
}
