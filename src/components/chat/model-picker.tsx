"use client";

import { Check, ChevronDown, Settings2 } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";
import useSWR from "swr";
import { useFormat, useT } from "@/client/app-context";
import { cn, Menu, MenuContent, MenuItem, MenuLabel, MenuLine, MenuTrigger } from "@/components/ui";
import type { ModelView, ProviderView } from "@/shared/types";

export interface ProvidersResponse {
  providers: ProviderView[];
  rejected: Array<{ name: string; reason: string }>;
}

export const useProviders = () => useSWR<ProvidersResponse>("/api/providers", { refreshInterval: 120_000 });

export function useModelLabel(): (ref: string) => string {
  const { data } = useProviders();
  return useCallback((ref: string) => data?.providers.flatMap((provider) => provider.models).find((model) => model.ref === ref)?.label ?? ref.replace(/^[^/]+\//, ""), [data]);
}

export function ModelPicker({ value, onChange, framed }: { value: string; onChange(ref: string): void; framed?: boolean }) {
  const t = useT();
  const { data } = useProviders();
  const label = useModelLabel();
  const ready = data?.providers.filter((provider) => provider.connected && provider.enabled) ?? [];
  return (
    <Menu>
      <MenuTrigger className={cn("inline-flex h-8 max-w-52 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-raise hover:text-ink", framed && "border border-line-strong bg-canvas")} aria-label={t("chooseModel")}>
        <span className="truncate">{value === "auto" ? t("modelAuto") : label(value)}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      </MenuTrigger>
      <MenuContent className="w-80 max-w-[calc(100vw-24px)]">
        <Option chosen={value === "auto"} title={t("modelAuto")} detail={t("modelAutoDetail")} onSelect={() => onChange("auto")} />
        {ready.map((provider) => (
          <div key={provider.id}>
            <MenuLabel>{provider.name}</MenuLabel>
            {provider.models.map((model) => <ModelOption key={model.ref} model={model} chosen={value === model.ref} onSelect={() => onChange(model.ref)} />)}
          </div>
        ))}
        <MenuLine />
        <MenuItem asChild><Link href="/settings/models"><Settings2 className="size-4 shrink-0 text-faint" aria-hidden />{t("manageModels")}</Link></MenuItem>
      </MenuContent>
    </Menu>
  );
}

function ModelOption({ model, chosen, onSelect }: { model: ModelView; chosen: boolean; onSelect(): void }) {
  const t = useT();
  const format = useFormat();
  const usable = model.availability === "available" || model.availability === "cooldown";
  const state = usable ? model.description : `${model.reason}${model.availableAt ? ` ${t("resetsAt", { time: format.short(model.availableAt) })}` : ""}`;
  return <Option chosen={chosen} disabled={!usable} title={model.label} detail={state} onSelect={onSelect} />;
}

function Option({ title, detail, chosen, disabled, onSelect }: { title: string; detail: string; chosen: boolean; disabled?: boolean; onSelect(): void }) {
  return (
    <MenuItem disabled={disabled} onSelect={onSelect} className="items-start">
      <Check className={cn("mt-0.5 size-4 shrink-0", !chosen && "opacity-0")} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs leading-snug text-faint">{detail}</span>
      </span>
    </MenuItem>
  );
}
