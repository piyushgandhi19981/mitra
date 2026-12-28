import { useState } from "react";
import { View } from "react-native";
import type { FileView } from "@shared/types";
import { fileSize, messageOf, useT } from "@/lib/i18n";
import { useColors } from "@/lib/theme";
import { saveFile, shareFile } from "@/lib/transfer";
import { notify } from "./feedback";
import { Icon, IconButton, Spinner, Txt, type IconName } from "./ui";

const ICONS: Array<[IconName, string]> = [
  ["grid", "xlsx csv tsv"], ["monitor", "pptx"], ["image", "png jpg jpeg webp gif"], ["code", "js ts tsx jsx py java json go rs c cpp sql"], ["file-text", "pdf docx txt md html htm"],
];

export function fileIcon(name: string): IconName {
  const ending = name.split(".").pop()?.toLowerCase() ?? "";
  return ICONS.find(([, endings]) => endings.split(" ").includes(ending))?.[0] ?? "file";
}

/** A file the user can save to the phone or pass on to another app. */
export function FileCard({ file, note }: { file: FileView; note?: string }) {
  const c = useColors();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const act = async (action: "save" | "share") => {
    setBusy(true);
    try {
      if (action === "share") await shareFile(file);
      else if (await saveFile(file)) notify(t("savedTo", { name: file.name }));
    } catch (error) {
      notify(messageOf(t, error));
    } finally {
      setBusy(false);
    }
  };
  const kind = file.name.includes(".") ? file.name.split(".").pop()!.toUpperCase() : "";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 11, borderWidth: 1, borderColor: c.line, borderRadius: 12, backgroundColor: c.canvas, paddingVertical: 8, paddingLeft: 11, paddingRight: 4 }}>
      <View style={{ width: 36, height: 36, borderRadius: 9, backgroundColor: c.raise, alignItems: "center", justifyContent: "center" }}><Icon name={fileIcon(file.name)} size={17} /></View>
      <View style={{ flex: 1 }}>
        <Txt size={14} weight="medium" numberOfLines={1}>{file.name}</Txt>
        <Txt size={12} tone="faint" numberOfLines={note ? 2 : 1}>{[kind, fileSize(file.size), file.pages ? t("pages", { count: file.pages }) : null, note].filter(Boolean).join(" · ")}</Txt>
      </View>
      {busy ? <View style={{ width: 84, alignItems: "center" }}><Spinner /></View> : (
        <>
          <IconButton icon="download" label={`${t("download")}: ${file.name}`} onPress={() => act("save")} />
          <IconButton icon="share-2" label={`${t("share")}: ${file.name}`} onPress={() => act("share")} style={{ marginLeft: -4 }} />
        </>
      )}
    </View>
  );
}
