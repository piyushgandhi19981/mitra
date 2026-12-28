"use client";

import { ArrowDown, Check, CloudOff, Copy, PanelRight, Trash2, Pin, PinOff, Pencil, MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { api, isMissing, messageOf } from "@/client/api";
import { duration, useT } from "@/client/app-context";
import { followRun, onRunEnd, seedRun, useLiveRun } from "@/client/live-runs";
import { Inspector } from "@/components/inspector/inspector";
import { PageHeader } from "@/components/shell/page";
import { Button, cn, Dialog, Empty, IconButton, Input, Menu, MenuContent, MenuItem, MenuLine, MenuTrigger, Sheet, Spinner, useConfirm } from "@/components/ui";
import type { ConversationDetail, MessageView, RunView } from "@/shared/types";
import { Answer } from "./answer";
import { Composer, type Started } from "./composer";
import { FileCard } from "./files";
import { MemorySuggestions } from "./memory-suggestions";
import { useModelLabel } from "./model-picker";
import { RunCard } from "./run-card";
import { isActive, SourceList } from "./run-parts";

const WIDE = "(min-width: 1180px)";
const watchWidth = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

export function Conversation({ id }: { id: string }) {
  const t = useT();
  const { data, error, mutate } = useSWR<ConversationDetail>(`/api/conversations/${id}`);
  const { mutate: refresh } = useSWRConfig();
  const [inspected, setInspected] = useState<string | null>(null);
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE).matches, () => true);
  const lastRun = data?.runs.at(-1);
  const live = useLiveRun(lastRun?.id)?.run ?? lastRun ?? null;
  const shown = data?.runs.find((run) => run.id === inspected);
  const { container, content, atEnd, jump } = useStickyScroll(data?.messages.length ?? 0);

  useEffect(() => data?.runs.forEach(seedRun), [data]);
  useEffect(() => onRunEnd(() => void mutate()), [mutate]);

  const started = (result: Started) => {
    void mutate((current) => (current ? { ...current, messages: [...current.messages, result.message] } : current), { revalidate: false }).then(() => {
      followRun(result.runId);
      return mutate();
    });
    void refresh("/api/conversations");
    jump();
  };

  if (isMissing(error)) return <><PageHeader title="Mitra" /><Empty icon={Trash2} title={t("chatGone")}>{t("chatGoneDetail")}</Empty></>;
  // A short loss of connection must not hide a chat that is already on the screen.
  if (error && !data) return <><PageHeader title="Mitra" /><Empty icon={CloudOff} title={t("loadFailed")} action={<Button onClick={() => mutate()}>{t("tryAgain")}</Button>}>{messageOf(error)}</Empty></>;
  if (!data) return <><PageHeader title="" /><Spinner label={t("loading")} /></>;
  const inspect = (runId: string) => setInspected((current) => (current === runId ? null : runId));
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader title={data.title} actions={<>
          {live && <IconButton icon={PanelRight} label={t("inspector")} side="bottom" aria-pressed={inspected !== null} onClick={() => setInspected(inspected ? null : live.id)} className={cn(inspected && "bg-raise text-ink")} />}
          <ConversationMenu conversation={data} onChanged={() => mutate()} />
        </>} />
        <div className="relative min-h-0 flex-1">
          <div ref={container} className="h-full overflow-y-auto" tabIndex={-1}>
            <div ref={content} className="mx-auto max-w-3xl space-y-8 px-4 py-6 sm:px-6">
              {data.messages.filter((message) => message.role === "user").map((message) => (
                <Exchange key={message.id} question={message} answer={data.messages.find((entry) => entry.role === "assistant" && entry.runId === message.runId)} run={data.runs.find((run) => run.id === message.runId)} onInspect={inspect} />
              ))}
            </div>
          </div>
          {!atEnd && <IconButton icon={ArrowDown} label={t("toEnd")} look="outline" onClick={jump} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full" />}
        </div>
        <div className="mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <Composer key={id} conversationId={id} run={live} onStarted={started} />
        </div>
      </div>
      {shown && (wide ? (
        <aside aria-label={t("inspector")} className="w-[23.5rem] shrink-0 border-s"><LiveInspector run={shown} onClose={() => setInspected(null)} /></aside>
      ) : (
        <Sheet open side="bottom" title={t("inspector")} onOpenChange={(open) => !open && setInspected(null)}><LiveInspector run={shown} onClose={() => setInspected(null)} /></Sheet>
      ))}
    </div>
  );
}

function LiveInspector({ run, onClose }: { run: RunView; onClose(): void }) {
  return <Inspector run={useLiveRun(run.id)?.run ?? run} onClose={onClose} />;
}

/** One question with the work it caused and the answer. */
function Exchange({ question, answer, run: loaded, onInspect }: { question: MessageView; answer?: MessageView; run?: RunView; onInspect(runId: string): void }) {
  const live = useLiveRun(question.runId);
  const run = live?.run ?? loaded;
  const final = answer ?? live?.message ?? undefined;
  return (
    <article className="space-y-5">
      <div className="ms-auto w-fit max-w-[88%] space-y-2">
        {question.files.length > 0 && <div className="space-y-2">{question.files.map((file) => <FileCard key={file.id} file={file} />)}</div>}
        <p className="ms-auto w-fit rounded-2xl rounded-ee-md bg-raise px-4 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{question.content}</p>
      </div>
      {run && <RunCard run={run} onInspect={() => onInspect(run.id)} />}
      {final ? <Finished message={final} run={run} onInspect={onInspect} /> : run?.draft ? <Answer text={run.draft} sources={run.sources} live={isActive(run)} /> : null}
    </article>
  );
}

function Finished({ message, run, onInspect }: { message: MessageView; run?: RunView; onInspect(runId: string): void }) {
  const t = useT();
  const label = useModelLabel();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1_500);
  };
  return (
    <div className="space-y-4">
      {message.files.length > 0 && <div className="grid gap-2">{message.files.map((file) => <FileCard key={file.id} file={file} />)}</div>}
      <Answer text={message.content} sources={message.sources} />
      {message.sources.length > 0 && (
        <details className="rounded-xl border px-2 py-1.5">
          <summary className="px-2 py-1 text-[13px] text-muted">{t("sourcesCount", { count: message.sources.length })}</summary>
          <SourceList sources={message.sources} />
        </details>
      )}
      {run?.tools.some((tool) => tool.name === "suggest_memory" && tool.status === "done") && <MemorySuggestions />}
      <div className="flex items-center gap-1 text-xs text-faint">
        <IconButton icon={copied ? Check : Copy} label={t("copyAnswer")} onClick={copy} className="-ms-2 size-8" />
        {run && <button type="button" onClick={() => onInspect(run.id)} className="rounded px-1 py-1 hover:text-ink">{[run.model && label(`${run.provider}/${run.model}`), duration(run.activeMs)].filter(Boolean).join(" · ")}</button>}
      </div>
    </div>
  );
}

function ConversationMenu({ conversation, onChanged }: { conversation: ConversationDetail; onChanged(): void }) {
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  const [title, setTitle] = useState<string | null>(null);
  const patch = async (body: { title?: string; pinned?: boolean }) => {
    try {
      await api(`/api/conversations/${conversation.id}`, { method: "PATCH", body });
      onChanged();
      await mutate("/api/conversations");
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  const remove = async () => {
    if (!(await confirm({ title: t("deleteChatTitle"), detail: t("deleteChatDetail"), confirm: t("delete"), danger: true }))) return;
    try {
      await api(`/api/conversations/${conversation.id}`, { method: "DELETE" });
      await mutate("/api/conversations");
      router.push("/");
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <>
      <Menu>
        <MenuTrigger aria-label={t("more")} className="inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raise hover:text-ink"><MoreHorizontal className="size-[18px]" aria-hidden /></MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={Pencil} onSelect={() => setTitle(conversation.title)}>{t("rename")}</MenuItem>
          <MenuItem icon={conversation.pinned ? PinOff : Pin} onSelect={() => patch({ pinned: !conversation.pinned })}>{t(conversation.pinned ? "unpin" : "pin")}</MenuItem>
          <MenuLine />
          <MenuItem icon={Trash2} danger onSelect={remove}>{t("deleteChat")}</MenuItem>
        </MenuContent>
      </Menu>
      <Dialog
        open={title !== null}
        onOpenChange={(open) => !open && setTitle(null)}
        title={t("rename")}
        footer={<Button look="primary" disabled={!title?.trim()} onClick={() => {
          void patch({ title: title!.trim() });
          setTitle(null);
        }}>{t("save")}</Button>}
      >
        <Input value={title ?? ""} maxLength={120} aria-label={t("rename")} onChange={(event) => setTitle(event.target.value)} />
      </Dialog>
    </>
  );
}

/** Keeps the newest text in view, unless the reader has scrolled up. */
function useStickyScroll(messages: number) {
  const container = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const loaded = messages > 0;

  const jump = useCallback(() => {
    stick.current = true;
    requestAnimationFrame(() => container.current?.scrollTo({ top: container.current.scrollHeight }));
  }, []);

  useLayoutEffect(() => {
    if (loaded && container.current) container.current.scrollTop = container.current.scrollHeight;
  }, [loaded]);

  useEffect(() => {
    const box = container.current;
    const inner = content.current;
    if (!loaded || !box || !inner) return;
    const onScroll = () => {
      stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      setAtEnd(stick.current);
    };
    const observer = new ResizeObserver(() => {
      if (stick.current) box.scrollTop = box.scrollHeight;
      else onScroll();
    });
    box.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(inner);
    return () => {
      box.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [loaded]);

  return { container, content, atEnd, jump };
}
