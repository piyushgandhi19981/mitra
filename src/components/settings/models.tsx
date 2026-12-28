"use client";

import { Check, ExternalLink, Eye, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, messageOf } from "@/client/api";
import { useApp, useFormat } from "@/client/app-context";
import { useProviders, type ProvidersResponse } from "@/components/chat/model-picker";
import { AvailabilityBadge } from "@/components/pages/usage";
import { PageSection } from "@/components/shell/page";
import { Badge, Button, buttonClass, Field, Input, Notice, SettingRow, Spinner, Switch, useConfirm } from "@/components/ui";
import type { TextKey } from "@/i18n";
import type { ProviderView } from "@/shared/types";

const GUARANTEE: Record<ProviderView["guarantee"], TextKey> = { local: "guarantee_local", hard_stop: "guarantee_hard_stop", price_capped: "guarantee_price_capped", user_confirmed: "guarantee_user_confirmed" };

export function ModelSettings() {
  const { t, settings, saveSettings } = useApp();
  const { data, mutate } = useProviders();
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Spinner label={t("loading")} />;
  // The easiest first step for a newcomer comes first, until something is connected.
  const start = data.providers.find((provider) => provider.id === "gemini");
  const isConnected = (provider: ProviderView) => provider.connected && provider.models.length > 0;
  const connected = data.providers.filter(isConnected);
  const others = data.providers.filter((provider) => !isConnected(provider)).sort((a, b) => Number(b === start) - Number(a === start));
  const update = (response: { providers: ProviderView[] }) => mutate((current) => ({ rejected: current?.rejected ?? [], providers: response.providers }), { revalidate: false });
  const save = async (provider: string, body: object) => {
    try {
      await update(await api<ProvidersResponse>(`/api/providers/${provider}`, { method: "PATCH", body }));
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <>
      <Notice icon={ShieldCheck} tone="good" title={t("freePromise")}>{t("freePromiseDetail")}</Notice>
      {connected.length > 0 && (
        <PageSection title={t("connectedModels")}>
          <div className="space-y-3">{connected.map((provider) => <ConnectedProvider key={provider.id} provider={provider} onSave={(body) => save(provider.id, body)} onUpdate={update} />)}</div>
          <div className="mt-4 border-t"><SettingRow title={t("autoSwitch")} detail={t("autoSwitchDetail")}><Switch label={t("autoSwitch")} checked={settings.autoSwitchModels} onChange={(autoSwitchModels) => saveSettings({ autoSwitchModels })} /></SettingRow></div>
        </PageSection>
      )}
      <PageSection title={t(connected.length ? "addMore" : "chooseProvider")} detail={connected.length ? undefined : t("chooseProviderDetail")}>
        <ul className="divide-y rounded-xl border">
          {others.map((provider) => (
            <li key={provider.id} className="p-4">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{provider.name}{provider === start && <Badge tone="live">{t("bestStart")}</Badge>}</p>
                  <p className="mt-0.5 text-sm text-muted">{provider.tagline}</p>
                  {provider.unavailableReason && <p className="mt-1 text-[13px] text-faint">{provider.unavailableReason}</p>}
                </div>
                {provider.needsKey && <Button size="sm" look={provider === start && open === null ? "primary" : "outline"} aria-expanded={open === provider.id} onClick={() => setOpen(open === provider.id ? null : provider.id)}>{t(open === provider.id ? "close" : "connect")}</Button>}
              </div>
              {open === provider.id && <ConnectForm provider={provider} onConnected={async (response) => {
                await update(response);
                setOpen(null);
                toast.success(t("connectedToast", { name: provider.name }));
              }} />}
            </li>
          ))}
        </ul>
      </PageSection>
      <details className="rounded-xl border px-4 py-3 text-sm">
        <summary className="font-medium">{t("rejected")}</summary>
        <p className="mt-2 text-faint">{t("rejectedDetail")}</p>
        <dl className="mt-3 space-y-2">{data.rejected.map((entry) => <div key={entry.name} className="sm:grid sm:grid-cols-[11rem_1fr] sm:gap-3"><dt className="font-medium">{entry.name}</dt><dd className="text-muted">{entry.reason}</dd></div>)}</dl>
      </details>
    </>
  );
}

function Facts({ provider }: { provider: ProviderView }) {
  const { t } = useApp();
  const format = useFormat();
  return (
    <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-[8rem_1fr]">
      <dt className="text-faint">{t("whyFree")}</dt><dd>{t(GUARANTEE[provider.guarantee])}</dd>
      <dt className="text-faint">{t("allowance")}</dt><dd>{provider.allowance}</dd>
      <dt className="text-faint">{t("dataUse")}</dt><dd>{provider.dataUse}</dd>
      <dt className="text-faint">{t("checkedOn")}</dt>
      <dd>{format.day(provider.verifiedOn)} · {provider.sources.map((source, index) => <span key={source.url}>{index > 0 && ", "}<a href={source.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{source.label}</a></span>)}</dd>
    </dl>
  );
}

function ConnectForm({ provider, onConnected }: { provider: ProviderView; onConnected(response: ProvidersResponse): Promise<void> }) {
  const { t } = useApp();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await onConnected(await api<ProvidersResponse>("/api/providers", {
        method: "POST",
        body: {
          provider: provider.id, apiKey: String(form.get("key")), confirmed: true,
          accountId: form.get("account") ? String(form.get("account")) : undefined,
          budgetUsd: form.get("budget") ? Number(form.get("budget")) : undefined,
        },
      }));
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  return (
    <form method="post" onSubmit={submit} className="mt-4 space-y-5 border-t pt-4">
      <Facts provider={provider} />
      <ol className="space-y-4 text-sm">
        <li>
          <p className="mb-2 font-medium">1. {t("getKey")}</p>
          <a href={provider.keyUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm")}><ExternalLink className="size-4" aria-hidden />{t("openKeyPage")}</a>
          {t(`keyHelp_${provider.id}` as TextKey) && <p className="mt-2 text-[13px] text-muted">{t(`keyHelp_${provider.id}` as TextKey)}</p>}
        </li>
        <li className="space-y-3">
          <p className="font-medium">2. {t("confirmFree")}</p>
          {provider.conditions.map((condition, index) => (
            <label key={condition} htmlFor={`${provider.id}-${index}`} className="flex items-start gap-2.5">
              <input id={`${provider.id}-${index}`} type="checkbox" checked={ticked.has(index)} onChange={(event) => setTicked((current) => {
                const next = new Set(current);
                if (event.target.checked) next.add(index);
                else next.delete(index);
                return next;
              })} className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]" />
              <span>{condition}</span>
            </label>
          ))}
        </li>
        <li className="space-y-3">
          <p className="font-medium">3. {t("pasteKey")}</p>
          {provider.id === "cloudflare" && <Field label={t("accountId")} hint={t("accountIdHint")}>{(props) => <Input {...props} name="account" required autoComplete="off" spellCheck={false} className="font-mono text-sm" />}</Field>}
          <Field label={t("apiKey")} hint={t("apiKeyHint")} error={error}>{(props) => <Input {...props} name="key" type="password" required autoComplete="off" spellCheck={false} className="font-mono text-sm" />}</Field>
          {provider.id === "anthropic" && <Field label={t("monthlyLimit")} hint={t("monthlyLimitHint")}>{(props) => <Input {...props} name="budget" type="number" min={1} max={1000} step={1} defaultValue={20} required className="w-32" />}</Field>}
        </li>
      </ol>
      <Button type="submit" look="primary" busy={busy} disabled={ticked.size < provider.conditions.length}>{t("checkAndConnect")}</Button>
    </form>
  );
}

function ConnectedProvider({ provider, onSave, onUpdate }: { provider: ProviderView; onSave(body: object): Promise<void>; onUpdate(response: ProvidersResponse): unknown }) {
  const { t, settings, saveSettings } = useApp();
  const format = useFormat();
  const confirm = useConfirm();
  const remove = async () => {
    if (!(await confirm({ title: t("removeKeyTitle", { name: provider.name }), detail: t("removeKeyDetail"), confirm: t("remove"), danger: true }))) return;
    try {
      await onUpdate(await api<ProvidersResponse>(`/api/providers/${provider.id}`, { method: "DELETE" }));
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <section className="rounded-xl border p-4" aria-label={provider.name}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{provider.name}</p>
          <p className="text-[13px] text-faint">{provider.keyHint ? t("keyEnding", { hint: provider.keyHint }) : provider.tagline}</p>
        </div>
        <Switch label={t("useProvider", { name: provider.name })} checked={provider.enabled} onChange={(enabled) => onSave({ enabled })} />
      </div>
      <ul className="mt-3 divide-y border-y">
        {provider.models.map((model) => {
          const chosen = settings.defaultModel === model.ref;
          return (
            <li key={model.ref} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex items-center gap-1.5 font-medium">{model.label}{model.vision && <span title={t("canSee")}><Eye className="size-3.5 text-faint" aria-label={t("canSee")} /></span>}</p>
                <p className="text-[13px] text-faint">{model.description}</p>
                {model.reason && model.availability !== "off" && <p className="text-[13px] text-live-ink">{model.reason}</p>}
              </div>
              <AvailabilityBadge model={model} />
              <Button size="sm" look="quiet" icon={chosen ? Check : undefined} aria-pressed={chosen} onClick={() => saveSettings({ defaultModel: chosen ? "auto" : model.ref })}>{t(chosen ? "isDefault" : "makeDefault")}</Button>
            </li>
          );
        })}
      </ul>
      {provider.budget && <p className="mt-3 text-[13px] text-muted">{t("budgetUsed", { used: provider.budget.usedUsd.toFixed(2), limit: format.number(provider.budget.limitUsd) })}</p>}
      {provider.guarantee !== "local" && (
        <>
          <SettingRow title={t("shareMemories")} detail={provider.learnsFromData ? t("shareMemoriesWarn") : t("shareMemoriesDetail")}><Switch label={t("shareMemories")} checked={provider.shareMemories} onChange={(shareMemories) => onSave({ shareMemories })} /></SettingRow>
          <details className="text-[13px]"><summary className="text-muted">{t("conditionsTitle")}</summary><div className="mt-3 space-y-3"><Facts provider={provider} /><ul className="list-disc space-y-1 ps-4 text-muted">{provider.conditions.map((condition) => <li key={condition}>{condition}</li>)}</ul><Button size="sm" look="danger" onClick={remove}>{t("removeKey")}</Button></div></details>
        </>
      )}
    </section>
  );
}
