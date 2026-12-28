import { View } from "react-native";
import type { FileView } from "@shared/types";
import { FileCard } from "@/components/files";
import { List } from "@/components/list";
import { Empty, Header } from "@/components/ui";
import { useFormat, useT } from "@/lib/i18n";
import { useLoad } from "@/lib/load";

export default function Files() {
  const t = useT();
  const format = useFormat();
  const files = useLoad<{ files: FileView[] }>("/api/files");
  return (
    <View style={{ flex: 1 }}>
      <Header title={t("files")} />
      <List
        source={files}
        items={files.data?.files ?? []}
        empty={<Empty icon="folder" title={t("noFiles")}>{t("noFilesDetail")}</Empty>}
        renderItem={(file) => <FileCard file={file} note={`${t(file.origin === "generated" ? "madeByMitra" : "uploadedByYou")} · ${format.short(file.createdAt)}`} />}
      />
    </View>
  );
}
