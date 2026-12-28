"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useT } from "@/client/app-context";
import { Page } from "@/components/shell/page";
import { cn } from "@/components/ui";
import type { TextKey } from "@/i18n";

const TABS: Array<{ href: string; text: TextKey }> = [
  { href: "/settings/models", text: "models" },
  { href: "/settings/general", text: "general" },
  { href: "/settings/tools", text: "tools" },
  { href: "/settings/security", text: "security" },
  { href: "/settings/data", text: "yourData" },
];

export function SettingsFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  return (
    <Page title={t("settings")}>
      <nav aria-label={t("settings")} className="-mx-1 !mb-7 flex gap-1 overflow-x-auto border-b">
        {TABS.map((tab) => {
          const active = pathname === tab.href;
          return <Link key={tab.href} href={tab.href} aria-current={active ? "page" : undefined} className={cn("-mb-px border-b-2 border-transparent px-3 pb-2.5 text-sm whitespace-nowrap text-muted hover:text-ink", active && "border-ink font-medium text-ink")}>{t(tab.text)}</Link>;
        })}
      </nav>
      {children}
    </Page>
  );
}
