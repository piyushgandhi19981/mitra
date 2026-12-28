"use client";

import { Check, Circle } from "lucide-react";
import { useState } from "react";
import { applyAppearance } from "@/client/app-context";
import { toTheme, translator, type TextKey } from "@/i18n";
import type { Locale, SetupView } from "@/shared/types";
import { AuthFrame } from "./auth-form";

const ITEMS: Array<{ id: SetupView["missing"][number]; title: TextKey; detail: TextKey }> = [
  { id: "database", title: "setupDatabase", detail: "setupDatabaseDetail" },
  { id: "secret", title: "setupSecret", detail: "setupSecretDetail" },
  { id: "setupCode", title: "setupCodeItem", detail: "setupCodeItemDetail" },
];

/** Shown online until the hosting has everything Mitra needs. */
export function SetupGuide({ missing, locale: initial }: { missing: SetupView["missing"]; locale: Locale }) {
  const [locale, setLocale] = useState(initial);
  const t = translator(locale);
  return (
    <AuthFrame locale={locale} title={t("setupTitle")} detail={t("setupDetail")} onLocale={(next) => {
      setLocale(next);
      applyAppearance(next, toTheme(document.documentElement.dataset.theme));
    }}>
      <ol className="space-y-5">
        {ITEMS.map((item) => {
          const ok = !missing.includes(item.id);
          return (
            <li key={item.id} className="flex gap-3">
              {ok ? <Check className="mt-0.5 size-5 shrink-0 text-good" aria-label={t("ready")} /> : <Circle className="mt-0.5 size-5 shrink-0 text-live" aria-label={t("missing")} />}
              <div><p className="font-medium">{t(item.title)}</p>{!ok && <p className="mt-0.5 text-sm text-muted">{t(item.detail)}</p>}</div>
            </li>
          );
        })}
      </ol>
      <p className="mt-6 rounded-xl bg-raise px-4 py-3 text-sm text-muted">{t("setupRedeploy")}</p>
    </AuthFrame>
  );
}
