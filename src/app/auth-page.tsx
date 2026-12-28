import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { LOCALE_COOKIE, toLocale } from "@/i18n";
import { registrationState } from "@/server/auth/service";
import { readSession } from "@/server/auth/sessions";
import { isShared, setupComplete } from "@/server/env";
import { readSessionCookie } from "@/server/http/session-cookie";

/** Shared by the sign-in, sign-up and reset pages: sends everyone to the page that fits their situation. */
export async function AuthPage({ mode }: { mode: "login" | "signup" | "reset" }) {
  if (!setupComplete()) redirect("/setup");
  const jar = await cookies();
  const token = readSessionCookie(jar);
  if (token && (await readSession(token))) redirect("/");
  const registration = await registrationState();
  if (registration === "first_run" && mode !== "signup") redirect("/signup");
  if (registration === "closed" && mode === "signup") redirect("/login");
  if (mode === "reset" && !isShared()) redirect("/login");
  return <AuthForm mode={mode} locale={toLocale(jar.get(LOCALE_COOKIE)?.value)} registration={registration} needsSetupCode={isShared()} />;
}
