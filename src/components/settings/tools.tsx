"use client";

import { ExternalLink, FolderGit2, Plug, RefreshCw, Search, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf } from "@/client/api";
import { useFormat, useT } from "@/client/app-context";
import { PageSection } from "@/components/shell/page";
import { Badge, Button, buttonClass, cn, Dialog, Field, IconButton, Input, Notice, Spinner, Switch, useConfirm } from "@/components/ui";
import type { IntegrationsView, McpServerView } from "@/shared/types";

export function ToolSettings() {
  const t = useT();
  const result = useSearchParams().get("github");
  const { data, mutate } = useSWR<IntegrationsView>("/api/integrations");
  if (!data) return <Spinner label={t("loading")} />;
  const update = (next: IntegrationsView) => void mutate(next, { revalidate: false });
  return (
    <>
      {result && <Notice tone={result === "connected" ? "good" : "bad"}>{t(result === "connected" ? "githubConnected" : result === "cancelled" ? "githubCancelled" : "githubFailed")}</Notice>}
      <PageSection title={t("webSearch")} detail={t("webSearchDetail")}><SearchCard search={data.search} onChange={update} /></PageSection>
      <PageSection title="GitHub" detail={t("githubDetail")}><GithubCard github={data.github} onChange={update} /></PageSection>
      <McpServers />
    </>
  );
}

function KeyForm({ label, hint, placeholder, onSave }: { label: string; hint: string; placeholder: string; onSave(value: string): Promise<void> }) {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("value")).trim();
    setBusy(true);
    setError("");
    try {
      await onSave(value);
    } catch (failure) {
      setError(messageOf(failure));
    }
    setBusy(false);
  };
  return (
    <form method="post" onSubmit={submit} className="space-y-3">
      <Field label={label} hint={hint} error={error}>{(props) => <Input {...props} name="value" type="password" required autoComplete="off" spellCheck={false} placeholder={placeholder} className="font-mono text-sm" />}</Field>
      <Button type="submit" size="sm" look="primary" busy={busy}>{t("save")}</Button>
    </form>
  );
}

function SearchCard({ search, onChange }: { search: IntegrationsView["search"]; onChange(view: IntegrationsView): void }) {
  const t = useT();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const remove = () => api<IntegrationsView>("/api/integrations/search", { method: "DELETE" }).then(onChange, (error: unknown) => toast.error(messageOf(error)));
  return (
    <div className="rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Search className="size-[18px] text-faint" aria-hidden />
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-medium">{t(search.connected ? "searchWithKey" : "searchKeyless")}</p>
          <p className="text-[13px] text-faint">{search.connected ? t("searchUsed", { used: format.number(search.usedThisMonth), limit: format.number(search.monthlyLimit), hint: search.hint ?? "" }) : t("searchKeylessDetail")}</p>
          {search.pausedUntil && <p className="text-[13px] text-live-ink">{t("searchPaused", { time: format.full(search.pausedUntil) })}</p>}
        </div>
        {search.connected ? <Button size="sm" look="danger" onClick={remove}>{t("remove")}</Button> : <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>{t("addKey")}</Button>}
      </div>
      {open && !search.connected && (
        <div className="mt-4 space-y-3 border-t pt-4">
          <a href="https://app.tavily.com" target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm")}><ExternalLink className="size-4" aria-hidden />{t("openKeyPage")}</a>
          <KeyForm label={t("tavilyKey")} hint={t("tavilyHint")} placeholder="tvly-…" onSave={async (key) => onChange(await api<IntegrationsView>("/api/integrations/search", { method: "PUT", body: { key } }))} />
        </div>
      )}
    </div>
  );
}

function GithubCard({ github, onChange }: { github: IntegrationsView["github"]; onChange(view: IntegrationsView): void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const remove = () => api<IntegrationsView>("/api/integrations/github", { method: "DELETE" }).then(onChange, (error: unknown) => toast.error(messageOf(error)));
  const signIn = () => api<{ url: string }>("/api/integrations/github", { method: "POST" }).then(({ url }) => window.location.assign(url), (error: unknown) => toast.error(messageOf(error)));
  return (
    <div className="rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FolderGit2 className="size-[18px] text-faint" aria-hidden />
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-medium">{github.connected ? t("githubAs", { hint: github.hint ?? "" }) : t("githubPublic")}</p>
          <p className="text-[13px] text-faint">{t(github.connected ? "githubReadOnly" : "githubPublicDetail")}</p>
        </div>
        {github.connected ? <Button size="sm" look="danger" onClick={remove}>{t("disconnect")}</Button> : (
          <>
            {github.oauthAvailable && <Button size="sm" look="primary" onClick={signIn}>{t("githubSignIn")}</Button>}
            <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>{t("useToken")}</Button>
          </>
        )}
      </div>
      {open && !github.connected && (
        <div className="mt-4 space-y-3 border-t pt-4">
          <p className="text-[13px] text-muted">{t("githubTokenHelp")}</p>
          <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer" className={buttonClass("outline", "sm")}><ExternalLink className="size-4" aria-hidden />{t("openKeyPage")}</a>
          <KeyForm label={t("githubToken")} hint={t("apiKeyHint")} placeholder="github_pat_…" onSave={async (token) => onChange(await api<IntegrationsView>("/api/integrations/github", { method: "PUT", body: { token } }))} />
        </div>
      )}
    </div>
  );
}

function McpServers() {
  const t = useT();
  const confirm = useConfirm();
  const { data, mutate } = useSWR<{ servers: McpServerView[] }>("/api/mcp");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const change = async (server: McpServerView, method: "PATCH" | "DELETE", body?: object) => {
    setBusy(server.id);
    try {
      await api(`/api/mcp/${server.id}`, { method, body });
      await mutate();
    } catch (error) {
      toast.error(messageOf(error));
    }
    setBusy(null);
  };
  const remove = async (server: McpServerView) => {
    if (await confirm({ title: t("removeServerTitle", { name: server.name }), confirm: t("remove"), danger: true })) await change(server, "DELETE");
  };
  return (
    <PageSection title={t("mcpTitle")} detail={t("mcpDetail")} actions={<Button size="sm" icon={Plug} onClick={() => setAdding(true)}>{t("addServer")}</Button>}>
      {data?.servers.length === 0 && <p className="rounded-xl border px-4 py-6 text-center text-sm text-faint">{t("noServers")}</p>}
      <ul className="space-y-3">
        {data?.servers.map((server) => (
          <li key={server.id} className="rounded-xl border p-4">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1"><p className="font-medium">{server.name}</p><p className="truncate text-[13px] text-faint">{server.url}</p></div>
              <IconButton icon={RefreshCw} label={t("refreshTools")} disabled={busy === server.id} onClick={() => change(server, "PATCH", { refresh: true })} />
              <IconButton icon={Trash2} label={t("remove")} disabled={busy === server.id} onClick={() => remove(server)} />
              <Switch label={t("useProvider", { name: server.name })} checked={server.enabled} disabled={busy === server.id} onChange={(enabled) => change(server, "PATCH", { enabled })} />
            </div>
            <ul className={cn("mt-3 divide-y border-t", !server.enabled && "opacity-50")}>
              {server.tools.map((tool) => (
                <li key={tool.name} className="flex items-start gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1"><p className="font-mono text-[13px]">{tool.name}</p><p className="line-clamp-2 text-[13px] text-faint">{tool.description}</p></div>
                  <span className="flex items-center gap-2 text-[13px] text-muted">{t(tool.trusted ? "runsAlone" : "asksFirst")}<Switch label={`${tool.name}: ${t("runsAlone")}`} checked={tool.trusted} disabled={busy === server.id} onChange={(trusted) => change(server, "PATCH", { trust: { tool: tool.name, trusted } })} /></span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {adding && <AddServer onClose={() => setAdding(false)} onAdded={() => void mutate()} />}
    </PageSection>
  );
}

function AddServer({ onClose, onAdded }: { onClose(): void; onAdded(): void }) {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api("/api/mcp", { method: "POST", body: { name: form.get("name"), url: form.get("url"), authorization: form.get("authorization") || undefined } });
      onAdded();
      onClose();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open title={t("addServer")} description={t("addServerDetail")} onOpenChange={(open) => !open && onClose()} footer={<Button type="submit" form="mcp-form" look="primary" busy={busy}>{t("checkAndConnect")}</Button>}>
      <form method="post" id="mcp-form" onSubmit={submit} className="space-y-4">
        <Field label={t("name")}>{(props) => <Input {...props} name="name" required maxLength={60} />}</Field>
        <Field label={t("serverAddress")}>{(props) => <Input {...props} name="url" type="url" required placeholder="https://…" />}</Field>
        <Field label={t("authorization")} hint={t("authorizationHint")} error={error}>{(props) => <Input {...props} name="authorization" type="password" autoComplete="off" />}</Field>
        <p className="flex items-center gap-2 text-[13px] text-faint"><Badge>MCP</Badge>{t("mcpAsk")}</p>
      </form>
    </Dialog>
  );
}
