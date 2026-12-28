"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import useSWR from "swr";
import { useFormat, useT } from "@/client/app-context";
import { Dialog, Input } from "@/components/ui";
import type { SearchHit } from "@/shared/types";

/** Looks through everything the user and Mitra have written. */
export function SearchDialog({ onClose, onOpen }: { onClose(): void; onOpen?(): void }) {
  const t = useT();
  const [query, setQuery] = useState("");
  return (
    <Dialog open wide title={t("searchTitle")} onOpenChange={(open) => !open && onClose()}>
      <Input autoFocus type="search" value={query} placeholder={t("searchPlaceholder")} aria-label={t("searchTitle")} onChange={(event) => setQuery(event.target.value)} />
      <SearchResults query={query} onOpen={() => {
        onClose();
        onOpen?.();
      }} />
    </Dialog>
  );
}

export function SearchResults({ query, onOpen }: { query: string; onOpen?(): void }) {
  const t = useT();
  const format = useFormat();
  const router = useRouter();
  const settled = useDeferredValue(query.trim());
  const { data } = useSWR<{ hits: SearchHit[] }>(settled.length > 1 ? `/api/search?q=${encodeURIComponent(settled)}` : null, { keepPreviousData: true });
  if (settled.length < 2) return null;
  if (data?.hits.length === 0) return <p className="py-8 text-center text-sm text-faint">{t("searchNone")}</p>;
  return (
    <ul className="-mx-2 mt-3">
      {data?.hits.map((hit) => (
        <li key={hit.messageId}>
          <button type="button" className="w-full rounded-lg px-2 py-2.5 text-start hover:bg-raise" onClick={() => {
            onOpen?.();
            router.push(`/c/${hit.conversationId}`);
          }}>
            <span className="flex items-baseline gap-3"><span className="min-w-0 flex-1 truncate text-sm font-medium">{hit.title}</span><span className="text-xs text-faint">{format.short(hit.createdAt)}</span></span>
            <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted">{hit.role === "user" ? `${t("you")}: ` : "Mitra: "}{hit.excerpt}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
