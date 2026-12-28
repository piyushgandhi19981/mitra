"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { api, messageOf, openFresh } from "@/client/api";
import { applyAppearance } from "@/client/app-context";
import { LogoTile, Wordmark } from "@/components/brand";
import { LOCALES, toTheme, translator, type Translate } from "@/i18n";
import type { Locale, Registration, UserView } from "@/shared/types";
import { RecoveryCode } from "./recovery-code";

/** Pages before sign-in. They know nothing about the user, so the language is chosen here. */

export function AuthFrame({ locale, onLocale, title, detail, children }: { locale: Locale; onLocale(locale: Locale): void; title: string; detail?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 py-8">
      <header className="flex w-full max-w-sm items-center justify-between">
        <span className="flex items-center gap-2.5"><LogoTile size={32} /><Wordmark height={20} /></span>
        <select aria-label="Language" value={locale} onChange={(event) => onLocale(event.target.value as Locale)} className="h-9 rounded-lg bg-transparent px-2 text-sm text-muted hover:bg-raise">
          {LOCALES.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </header>
      <main className="my-auto w-full max-w-sm py-10">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        {detail && <p className="mt-1.5 text-muted">{detail}</p>}
        <div className="mt-7">{children}</div>
      </main>
    </div>
  );
}

const input = "h-11 w-full rounded-lg border border-line-strong bg-canvas px-3 text-base outline-none focus:border-live focus:ring-1 focus:ring-live";
const submitButton = "h-11 w-full rounded-lg bg-ink font-medium text-canvas transition-opacity hover:opacity-85 disabled:opacity-50";

function TextField({ label, hint, ...rest }: { label: string; hint?: string; name: string } & React.ComponentProps<"input">) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={rest.name} className="block text-sm font-medium">{label}</label>
      <input id={rest.name} className={input} aria-describedby={hint ? `${rest.name}-hint` : undefined} {...rest} />
      {hint && <p id={`${rest.name}-hint`} className="text-[13px] text-faint">{hint}</p>}
    </div>
  );
}

type Mode = "login" | "signup" | "reset";

export function AuthForm({ mode, locale: initial, registration, needsSetupCode }: { mode: Mode; locale: Locale; registration: Registration; needsSetupCode: boolean }) {
  const [locale, setLocale] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const t: Translate = translator(locale);
  const first = registration === "first_run";
  const changeLocale = (next: Locale) => {
    setLocale(next);
    applyAppearance(next, toTheme(document.documentElement.dataset.theme));
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    setBusy(true);
    setError("");
    try {
      if (mode === "reset") {
        setCode((await api<{ recoveryCode: string }>("/api/auth/reset", { method: "POST", body: { email: text("email"), password: text("password"), code: text("code") } })).recoveryCode);
        setBusy(false);
        return;
      }
      const body = mode === "login"
        ? { email: text("email"), password: text("password") }
        : { email: text("email"), password: text("password"), name: text("name"), setupCode: text("setupCode") || undefined, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      const { user, recoveryCode } = await api<{ user: UserView; recoveryCode?: string }>(`/api/auth/${mode}`, { method: "POST", body });
      if (mode === "signup" && locale !== "en") await api("/api/me", { method: "PATCH", body: { settings: { locale } } }).catch(() => undefined);
      else applyAppearance(user.settings.locale, user.settings.theme);
      if (recoveryCode) setCode(recoveryCode);
      else openFresh("/");
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  const heading = code ? t(mode === "reset" ? "resetDone" : "welcomeTitle") : mode === "login" ? t("loginTitle") : mode === "reset" ? t("resetTitle") : first ? t("firstRunTitle") : t("signupTitle");
  const detail = code || mode === "login" ? undefined : mode === "reset" ? t("resetDetail") : first ? t("firstRunDetail") : t("signupDetail");
  return (
    <AuthFrame locale={locale} onLocale={changeLocale} title={heading} detail={detail}>
      {code ? (
        <div className="space-y-4" role="status">
          <RecoveryCode code={code} t={t} />
          <button type="button" onClick={() => openFresh(mode === "reset" ? "/login" : "/")} className={submitButton}>{t(mode === "reset" ? "recoverySavedSignIn" : "recoverySaved")}</button>
        </div>
      ) : (
        <form method="post" onSubmit={submit} className="space-y-4">
          {mode === "signup" && <TextField name="name" label={t("yourName")} autoComplete="name" required maxLength={80} />}
          <TextField name="email" type="email" label={t("email")} autoComplete="email" required maxLength={254} />
          <TextField name="password" type="password" label={t(mode === "reset" ? "newPassword" : "password")} autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? undefined : 10} required maxLength={200} hint={mode === "login" ? undefined : t("passwordHint")} />
          {mode === "reset" && <TextField name="code" label={t("recoveryCode")} autoComplete="off" autoCapitalize="none" spellCheck={false} required hint={t("recoveryHint")} />}
          {mode === "signup" && first && needsSetupCode && <TextField name="setupCode" type="password" label={t("setupCode")} autoComplete="off" required hint={t("setupCodeHint")} />}
          {error && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2.5 text-sm text-bad">{error}</p>}
          <button type="submit" disabled={busy} className={submitButton}>{t(mode === "login" ? "signIn" : mode === "reset" ? "setPassword" : "createAccount")}</button>
        </form>
      )}
      {mode === "login" && registration === "open" && (
        <div className="mt-6 border-t pt-6">
          <p className="mb-3 text-sm text-muted">{t("newHere")}</p>
          <Link href="/signup" className="flex h-11 w-full items-center justify-center rounded-lg border border-line-strong font-medium hover:bg-raise">{t("createAccount")}</Link>
        </div>
      )}
      <p className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
        {mode === "login" && <Link href="/reset" className="underline underline-offset-4 hover:text-ink">{t("forgotPassword")}</Link>}
        {mode !== "login" && !first && !code && <Link href="/login" className="underline underline-offset-4 hover:text-ink">{t("signIn")}</Link>}
      </p>
    </AuthFrame>
  );
}
