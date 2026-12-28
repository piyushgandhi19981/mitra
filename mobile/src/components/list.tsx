import type { ReactElement, ReactNode } from "react";
import { FlatList, RefreshControl, View } from "react-native";
import { messageOf, useT } from "@/lib/i18n";
import type { Loaded } from "@/lib/load";
import { useColors } from "@/lib/theme";
import { Button, Notice, Spinner } from "./ui";

/** Says what went wrong and offers another try. */
export function Problem({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const t = useT();
  return <Notice tone="bad" action={<Button small icon="refresh-cw" title={t("tryAgain")} onPress={onRetry} />}>{messageOf(t, error)}</Notice>;
}

/** A list with pull to refresh and the usual states: loading, empty and failed. */
export function List<T extends { id: string }>({ source, items, top, empty, renderItem }: { source: Loaded<unknown>; items: T[]; top?: ReactNode; empty: ReactElement; renderItem(item: T): ReactElement }) {
  const c = useColors();
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => renderItem(item)}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 14, gap: 8, width: "100%", maxWidth: 720, alignSelf: "center" }}
      refreshControl={<RefreshControl refreshing={source.refreshing} onRefresh={() => void source.reload(true)} colors={[c.live]} tintColor={c.live} progressBackgroundColor={c.canvas} />}
      ListHeaderComponent={<View style={{ gap: 12 }}>{top}{source.error ? <Problem error={source.error} onRetry={() => void source.reload(true)} /> : null}</View>}
      ListEmptyComponent={source.data ? empty : source.error ? undefined : <View style={{ paddingVertical: 60 }}><Spinner size="large" /></View>}
    />
  );
}
