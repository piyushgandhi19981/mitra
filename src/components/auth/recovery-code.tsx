"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { Translate } from "@/i18n";

/** The code that replaces a forgotten password. Shown before and after sign-in, so it takes its texts from outside. */
export function RecoveryCode({ code, t }: { code: string; t: Translate }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // Without permission to copy, the code can still be selected and written down.
    }
  };
  return (
    <div className="rounded-xl border border-live bg-live-soft p-4">
      <p className="text-sm font-medium">{t("recoveryCode")}</p>
      <p className="mt-2 font-mono text-lg tracking-wide break-all select-all" data-testid="recovery-code">{code}</p>
      <p className="mt-2 text-[13px] text-muted">{t("recoveryDetail")}</p>
      <button type="button" onClick={copy} className="mt-3 inline-flex h-9 items-center gap-2 rounded-lg border border-line-strong bg-canvas px-3 text-sm font-medium hover:bg-raise">
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{t(copied ? "recoveryCopied" : "recoveryCopy")}
      </button>
    </div>
  );
}
