"use client";

import { Download } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, messageOf, openFresh, request, saveAs } from "@/client/api";
import { useT } from "@/client/app-context";
import { PageSection } from "@/components/shell/page";
import { Button, Dialog, Field, Input } from "@/components/ui";

export function DataSettings() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      await saveAs(await request("/api/account/export", { method: "POST" }), "mitra-export.zip");
    } catch (error) {
      toast.error(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <>
      <PageSection title={t("exportTitle")} detail={t("exportDetail")}><Button icon={Download} busy={busy} onClick={download}>{t("exportAction")}</Button></PageSection>
      <PageSection title={t("privacyTitle")}><p className="max-w-prose text-sm text-muted">{t("privacyDetail")}</p></PageSection>
      <PageSection title={t("deleteAccount")} detail={t("deleteAccountDetail")}><Button look="danger" onClick={() => setDeleting(true)}>{t("deleteAccount")}</Button></PageSection>
      {deleting && <DeleteDialog onClose={() => setDeleting(false)} />}
    </>
  );
}

function DeleteDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/account", { method: "DELETE", body: { password: new FormData(event.currentTarget).get("password") } });
      openFresh("/login");
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open title={t("deleteAccount")} description={t("deleteAccountWarn")} onOpenChange={(open) => !open && onClose()} footer={<><Button look="quiet" onClick={onClose}>{t("cancel")}</Button><Button type="submit" form="delete-form" look="danger" busy={busy}>{t("deleteForever")}</Button></>}>
      <form method="post" id="delete-form" onSubmit={submit}><Field label={t("password")} error={error}>{(props) => <Input {...props} name="password" type="password" autoComplete="current-password" required />}</Field></form>
    </Dialog>
  );
}
