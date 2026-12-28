"use client";

import { MonitorSmartphone, Smartphone } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, messageOf } from "@/client/api";
import { useFormat, useT } from "@/client/app-context";
import { RecoveryCode } from "@/components/auth/recovery-code";
import { PageSection } from "@/components/shell/page";
import { Badge, Button, Field, Input, Spinner } from "@/components/ui";
import { TEXT, type TextKey } from "@/i18n/text";
import type { AuditView, SessionView } from "@/shared/types";

export function SecuritySettings() {
  const t = useT();
  return (
    <>
      <PageSection title={t("changePassword")}><PasswordForm /></PageSection>
      <PageSection title={t("recoveryCode")} detail={t("recoveryDetail")}><RecoveryForm /></PageSection>
      <Sessions />
      <AuditLog />
    </>
  );
}

function PasswordForm() {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      setCode((await api<{ recoveryCode: string }>("/api/account/password", { method: "POST", body: { current: values.get("current"), next: values.get("next") } })).recoveryCode);
      form.reset();
      toast.success(t("passwordChanged"));
    } catch (failure) {
      setError(messageOf(failure));
    }
    setBusy(false);
  };
  return (
    <form method="post" onSubmit={submit} className="grid max-w-md gap-4">
      <Field label={t("currentPassword")}>{(props) => <Input {...props} name="current" type="password" autoComplete="current-password" required />}</Field>
      <Field label={t("newPassword")} hint={t("passwordHint")} error={error}>{(props) => <Input {...props} name="next" type="password" autoComplete="new-password" minLength={10} required />}</Field>
      <div><Button type="submit" busy={busy}>{t("changePassword")}</Button></div>
      {code && <RecoveryCode code={code} t={t} />}
    </form>
  );
}

function RecoveryForm() {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setBusy(true);
    setError("");
    try {
      setCode((await api<{ recoveryCode: string }>("/api/account/recovery", { method: "POST", body: { password } })).recoveryCode);
    } catch (failure) {
      setError(messageOf(failure));
    }
    setBusy(false);
  };
  if (code) return <div className="max-w-md"><RecoveryCode code={code} t={t} /></div>;
  return (
    <form method="post" onSubmit={submit} className="grid max-w-md gap-4">
      <Field label={t("password")} error={error}>{(props) => <Input {...props} name="password" type="password" autoComplete="current-password" required />}</Field>
      <div><Button type="submit" busy={busy}>{t("recoveryShow")}</Button></div>
    </form>
  );
}

function Sessions() {
  const t = useT();
  const format = useFormat();
  const { data, mutate } = useSWR<{ sessions: SessionView[] }>("/api/account/sessions");
  const end = async (id: string) => {
    try {
      await mutate(await api<{ sessions: SessionView[] }>("/api/account/sessions", { method: "POST", body: { end: id } }), { revalidate: false });
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  return (
    <PageSection title={t("devices")} detail={t("devicesDetail")} actions={(data?.sessions.length ?? 0) > 1 && <Button size="sm" look="danger" onClick={() => end("others")}>{t("signOutOthers")}</Button>}>
      {!data ? <Spinner label={t("loading")} /> : (
        <ul className="divide-y rounded-xl border">
          {data.sessions.map((session) => {
            const Icon = session.kind === "mobile" ? Smartphone : MonitorSmartphone;
            return (
              <li key={session.id} className="flex items-center gap-3 px-4 py-3">
                <Icon className="size-[18px] text-faint" aria-hidden />
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{session.device}</p><p className="text-xs text-faint">{t("lastActive", { time: format.full(session.lastSeenAt) })}</p></div>
                {session.current ? <Badge tone="good">{t("thisDevice")}</Badge> : <Button size="sm" onClick={() => end(session.id)}>{t("signOut")}</Button>}
              </li>
            );
          })}
        </ul>
      )}
    </PageSection>
  );
}

function AuditLog() {
  const t = useT();
  const format = useFormat();
  const { data } = useSWR<{ entries: AuditView[] }>("/api/account/activity");
  const name = (event: string) => {
    const key = `audit_${event.replace(/\W/g, "_")}`;
    return key in TEXT ? t(key as TextKey) : event;
  };
  const about = (detail: Record<string, unknown>) => ["title", "name", "provider", "tool", "reason", "server"].map((key) => detail[key]).find((value) => typeof value === "string") as string | undefined;
  return (
    <PageSection title={t("securityLog")} detail={t("securityLogDetail")}>
      {!data ? <Spinner label={t("loading")} /> : (
        <ul className="max-h-96 divide-y overflow-y-auto rounded-xl border">
          {data.entries.map((entry) => (
            <li key={entry.id} className="flex items-baseline gap-4 px-4 py-2 text-[13px]">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name(entry.event)}{about(entry.detail) && <span className="text-faint"> · {about(entry.detail)}</span>}</span>
              <time className="shrink-0 text-xs text-faint tabular-nums">{format.full(entry.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}
