"use client";

import { FileSearch, FileSpreadsheet, FolderGit2, GraduationCap, KeyRound, Newspaper, Plane, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSWRConfig } from "swr";
import { useApp } from "@/client/app-context";
import { followRun } from "@/client/live-runs";
import { Composer, type Started } from "@/components/chat/composer";
import { useProviders } from "@/components/chat/model-picker";
import { PageHeader } from "@/components/shell/page";
import { buttonClass } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { ConversationDetail } from "@/shared/types";

const EXAMPLES: Array<{ icon: LucideIcon; title: TextKey; prompt: TextKey }> = [
  { icon: Newspaper, title: "exResearch", prompt: "exResearchPrompt" },
  { icon: FileSpreadsheet, title: "exSheet", prompt: "exSheetPrompt" },
  { icon: Plane, title: "exTrip", prompt: "exTripPrompt" },
  { icon: FileSearch, title: "exCompare", prompt: "exComparePrompt" },
  { icon: GraduationCap, title: "exInterview", prompt: "exInterviewPrompt" },
  { icon: FolderGit2, title: "exGithub", prompt: "exGithubPrompt" },
];

export function Home() {
  const { t, user } = useApp();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data } = useProviders();
  const [example, setExample] = useState<{ text: string; key: number }>({ text: "", key: 0 });
  const connected = data?.providers.some((provider) => provider.connected && provider.enabled && provider.models.length > 0);

  const started = ({ conversation, message, runId }: Started) => {
    const detail: ConversationDetail = { ...conversation, messages: [message], runs: [] };
    void mutate(`/api/conversations/${conversation.id}`, detail, { revalidate: true });
    void mutate("/api/conversations");
    followRun(runId);
    router.push(`/c/${conversation.id}`);
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 pt-[clamp(1.5rem,11vh,7rem)] pb-12 sm:px-6">
          <h2 className="text-[clamp(1.6rem,1.2rem+2vw,2.1rem)] leading-tight font-semibold tracking-tight text-balance">{t("greeting", { name: user.name.split(" ")[0]! })}</h2>
          <p className="mt-1.5 mb-6 text-muted">{t("greetingDetail")}</p>
          {data && !connected && <ConnectFirst />}
          <Composer key={example.key} text={example.text || undefined} onStarted={started} tall />
          <h3 className="mt-9 mb-1 text-[13px] text-faint">{t("examples")}</h3>
          <ul className="divide-y">
            {EXAMPLES.map((entry) => (
              <li key={entry.title}>
                <button type="button" onClick={() => setExample((current) => ({ text: t(entry.prompt), key: current.key + 1 }))} className="group flex w-full items-start gap-3 py-3 text-start">
                  <entry.icon className="mt-0.5 size-[18px] shrink-0 text-faint group-hover:text-live-ink" aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{t(entry.title)}</span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] text-faint group-hover:text-muted">{t(entry.prompt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** Without a model Mitra cannot think, so this comes before everything else. */
function ConnectFirst() {
  const { t } = useApp();
  return (
    <section className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border border-live bg-live-soft px-5 py-4">
      <KeyRound className="size-5 shrink-0 text-live-ink" aria-hidden />
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-medium">{t("connectTitle")}</p>
        <p className="mt-0.5 text-sm text-muted">{t("connectDetail")}</p>
      </div>
      <Link href="/settings/models" className={buttonClass("primary")}>{t("connectAction")}</Link>
    </section>
  );
}
