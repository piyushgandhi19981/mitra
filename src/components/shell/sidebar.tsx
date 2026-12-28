"use client";

import { Activity, Brain, ChartNoAxesColumn, ChevronsUpDown, FolderOpen, ListTodo, LogOut, Pin, Search, Settings, SquarePen, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { api, openFresh } from "@/client/api";
import { useApp, useFormat, useT } from "@/client/app-context";
import { forgetRuns } from "@/client/live-runs";
import { LogoTile } from "@/components/brand";
import { Button, cn, Menu, MenuContent, MenuItem, MenuLabel, MenuLine, MenuTrigger } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { ApprovalView, ConversationView, RunStatus, TodoView } from "@/shared/types";
import { SearchDialog } from "./search";

const LINKS: Array<{ href: string; icon: LucideIcon; text: TextKey }> = [
  { href: "/activity", icon: Activity, text: "activity" },
  { href: "/tasks", icon: ListTodo, text: "tasks" },
  { href: "/files", icon: FolderOpen, text: "files" },
  { href: "/memory", icon: Brain, text: "memory" },
];

const DOT: Partial<Record<RunStatus, string>> = { queued: "bg-live animate-pulse-ring", running: "bg-live animate-pulse-ring", waiting_approval: "bg-live", waiting_quota: "bg-bad", failed: "bg-bad", paused: "bg-line-strong" };

export function Sidebar({ onNavigate }: { onNavigate?(): void }) {
  const t = useT();
  const pathname = usePathname();
  const [searching, setSearching] = useState(false);
  const { data: approvals } = useSWR<{ approvals: ApprovalView[] }>("/api/approvals", { refreshInterval: 30_000 });
  const { data: tasks } = useSWR<{ todos: TodoView[] }>("/api/todos");
  const [now] = useState(() => Date.now());
  const counts: Record<string, number> = {
    "/activity": approvals?.approvals.length ?? 0,
    "/tasks": tasks?.todos.filter((todo) => todo.status === "open" && todo.dueAt && Date.parse(todo.dueAt) < now).length ?? 0,
  };
  return (
    <nav aria-label={t("menu")} className="flex h-full flex-col" onClick={(event) => (event.target as HTMLElement).closest("a") && onNavigate?.()}>
      <div className="flex h-14 items-center px-4">
        <Link href="/" className="flex items-center gap-2.5 rounded-md text-[17px] font-semibold tracking-tight"><LogoTile size={26} />Mitra</Link>
      </div>
      <div className="space-y-0.5 px-2">
        <NavLink href="/" icon={SquarePen} active={pathname === "/"} strong>{t("newTask")}</NavLink>
        <button type="button" onClick={() => setSearching(true)} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted hover:bg-raise hover:text-ink"><Search className="size-4" aria-hidden />{t("search")}</button>
        {LINKS.map((link) => <NavLink key={link.href} href={link.href} icon={link.icon} active={pathname.startsWith(link.href)} count={counts[link.href]}>{t(link.text)}</NavLink>)}
      </div>
      <History />
      <UserMenu />
      {searching && <SearchDialog onClose={() => setSearching(false)} onOpen={onNavigate} />}
    </nav>
  );
}

function NavLink({ href, icon: Icon, active, count, strong, children }: { href: string; icon: LucideIcon; active: boolean; count?: number; strong?: boolean; children: string }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cn("flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted hover:bg-raise hover:text-ink", (active || strong) && "text-ink", active && "bg-raise font-medium")}>
      <Icon className="size-4" aria-hidden />
      <span className="flex-1">{children}</span>
      {!!count && <span className="min-w-5 rounded-full bg-live px-1.5 text-center text-xs font-medium text-[#1c1917] tabular-nums">{count}</span>}
    </Link>
  );
}

function History() {
  const t = useT();
  const format = useFormat();
  const pathname = usePathname();
  const { data } = useSWR<{ conversations: ConversationView[] }>("/api/conversations");
  const [now] = useState(() => Date.now());
  const groups = new Map<string, ConversationView[]>();
  const [today, yesterday] = [format.dayKey(now), format.dayKey(now - 86_400_000)];
  for (const conversation of data?.conversations ?? []) {
    const day = format.dayKey(conversation.updatedAt);
    const group = conversation.pinned ? t("pinned") : day === today ? t("today") : day === yesterday ? t("yesterday") : t("earlier");
    groups.set(group, [...(groups.get(group) ?? []), conversation]);
  }
  return (
    <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto border-t px-2 py-3">
      {data?.conversations.length === 0 && <p className="px-2.5 text-[13px] text-faint">{t("noChats")}</p>}
      {[...groups].map(([name, list]) => (
        <section key={name}>
          <h2 className="px-2.5 pb-1 text-xs text-faint">{name}</h2>
          <ul>
            {list.map((conversation) => {
              const active = pathname === `/c/${conversation.id}`;
              const dot = conversation.runStatus ? DOT[conversation.runStatus] : undefined;
              return (
                <li key={conversation.id}>
                  <Link href={`/c/${conversation.id}`} prefetch={false} aria-current={active ? "page" : undefined} title={conversation.title} className={cn("flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] text-muted hover:bg-raise hover:text-ink", active && "bg-raise text-ink")}>
                    <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
                    {conversation.pinned && !dot && <Pin className="size-3 text-faint" aria-hidden />}
                    {dot && <span className={cn("me-1 size-2 shrink-0 rounded-full", dot)} aria-hidden />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function UserMenu() {
  const t = useT();
  const { user } = useApp();
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    forgetRuns();
    openFresh("/login");
  };
  return (
    <div className="border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <Menu>
        <MenuTrigger asChild>
          <Button look="quiet" className="h-11 w-full justify-start gap-2.5 px-2.5 text-ink">
            <span className="flex size-7 items-center justify-center rounded-full bg-ink text-xs font-semibold text-canvas uppercase" aria-hidden>{[...user.name][0]}</span>
            <span className="min-w-0 flex-1 truncate text-start">{user.name}</span>
            <ChevronsUpDown className="size-4 text-faint" aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent side="top" className="w-60">
          <MenuLabel>{user.email}</MenuLabel>
          <MenuItem asChild><Link href="/settings/models"><Settings className="size-4 text-faint" aria-hidden />{t("settings")}</Link></MenuItem>
          <MenuItem asChild><Link href="/usage"><ChartNoAxesColumn className="size-4 text-faint" aria-hidden />{t("usage")}</Link></MenuItem>
          <MenuLine />
          <MenuItem icon={LogOut} onSelect={signOut}>{t("signOut")}</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
