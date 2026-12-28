"use client";

import { Menu as MenuIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/client/app-context";
import { cn, IconButton } from "@/components/ui";
import { useShell } from "./shell";

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  const t = useT();
  const { openMenu } = useShell();
  return (
    <header className={cn("flex h-14 shrink-0 items-center gap-1 px-2 lg:px-5", title ? "border-b" : "lg:hidden")}>
      <IconButton icon={MenuIcon} label={t("menu")} side="bottom" onClick={openMenu} className="lg:hidden" />
      {title && <h1 className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold">{title}</h1>}
      {actions}
    </header>
  );
}

/** A page of settings, lists or forms with a comfortable reading width. */
export function Page({ title, intro, actions, children }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={title} actions={actions} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-8 px-4 py-6 pb-16 sm:px-6">
          {intro && <p className="max-w-prose text-muted">{intro}</p>}
          {children}
        </div>
      </div>
    </div>
  );
}

export function PageSection({ title, detail, actions, children }: { title: string; detail?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {detail && <p className="mt-0.5 max-w-prose text-sm text-faint">{detail}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
