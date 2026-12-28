"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import { useT } from "@/client/app-context";
import { onRunEnd } from "@/client/live-runs";
import { ConfirmProvider, Sheet } from "@/components/ui";
import { Reminders } from "./reminders";
import { Sidebar } from "./sidebar";

const ShellContext = createContext<{ openMenu(): void }>({ openMenu: () => undefined });
export const useShell = () => useContext(ShellContext);

export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const { mutate } = useSWRConfig();
  // The menu shows what is running or waiting, whichever page is open.
  useEffect(() => onRunEnd(() => {
    void mutate("/api/conversations");
    void mutate("/api/approvals");
  }), [mutate]);
  // Remembering where the menu was opened closes it by itself on every page change.
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const value = useMemo(() => ({ openMenu: () => setMenuAt(pathname) }), [pathname]);
  return (
    <ShellContext value={value}>
      <ConfirmProvider>
        <a href="#main" className="sr-only z-50 rounded-lg bg-ink px-4 py-2 text-sm text-canvas focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{t("skip")}</a>
        <div className="flex h-dvh">
          <aside className="hidden w-64 shrink-0 border-e bg-side lg:block"><Sidebar /></aside>
          <Sheet open={menuAt === pathname} onOpenChange={(open) => setMenuAt(open ? pathname : null)} side="left" title={t("menu")}><Sidebar onNavigate={() => setMenuAt(null)} /></Sheet>
          <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main>
        </div>
        <Reminders />
      </ConfirmProvider>
    </ShellContext>
  );
}
