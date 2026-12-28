import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SetupGuide } from "@/components/auth/setup-guide";
import { LOCALE_COOKIE, toLocale } from "@/i18n";
import { setupItems } from "@/server/env";

export const metadata: Metadata = { title: "Setup" };

export default async function Page() {
  const locale = toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  const missing = setupItems().filter((item) => !item.ok).map((item) => item.id);
  if (!missing.length) redirect("/");
  return <SetupGuide missing={missing} locale={locale} />;
}
