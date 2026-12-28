import Feather from "@expo/vector-icons/Feather";
import { useRouter } from "expo-router";
import type { ComponentProps, ReactNode, Ref } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputInstance, type TextInputProps, type TextProps, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useT } from "@/lib/i18n";
import { FONT, useColors, type Colors } from "@/lib/theme";

export type IconName = ComponentProps<typeof Feather>["name"];

export function Icon({ name, size = 18, tone = "muted" }: { name: IconName; size?: number; tone?: keyof Colors }) {
  return <Feather aria-hidden importantForAccessibility="no" name={name} size={size} color={useColors()[tone]} />;
}

interface TxtProps extends TextProps {
  size?: number;
  tone?: keyof Colors;
  weight?: "regular" | "medium" | "semibold";
}

export function Txt({ size = 15, tone = "ink", weight = "regular", style, ...props }: TxtProps) {
  const c = useColors();
  return <Text {...props} style={[{ fontSize: size, lineHeight: Math.round(size * 1.5), color: c[tone], fontFamily: FONT[weight] }, style]} />;
}

/** A part of a text. Takes everything it does not set from the text around it. */
export function Span({ weight, style, ...props }: TextProps & { weight?: TxtProps["weight"] }) {
  return <Text {...props} style={[weight && { fontFamily: FONT[weight] }, style]} />;
}

export function Spinner({ size = "small" }: { size?: "small" | "large" }) {
  return <ActivityIndicator size={size} color={useColors().live} />;
}

interface ButtonProps {
  title: string;
  onPress(): void;
  look?: "primary" | "outline" | "danger";
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({ title, onPress, look = "outline", icon, busy, disabled, small, style }: ButtonProps) {
  const c = useColors();
  const tone = look === "outline" ? "ink" : "canvas";
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, borderRadius: 10, paddingHorizontal: small ? 13 : 16, minHeight: small ? 40 : 48, borderWidth: 1, opacity: off ? 0.55 : pressed ? 0.8 : 1 },
        look === "primary" ? { backgroundColor: c.ink, borderColor: c.ink } : look === "danger" ? { backgroundColor: c.bad, borderColor: c.bad } : { backgroundColor: pressed ? c.raise : c.canvas, borderColor: c.lineStrong },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={c[tone]} /> : icon ? <Icon name={icon} size={16} tone={tone} /> : null}
      <Txt size={small ? 14 : 15} weight="medium" tone={tone} numberOfLines={1}>{title}</Txt>
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, tone = "muted", disabled, size = 20, style }: { icon: IconName; label: string; onPress(): void; tone?: keyof Colors; disabled?: boolean; size?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} hitSlop={4} style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.raise : "transparent", opacity: disabled ? 0.4 : 1 }, style]}>
      <Icon name={icon} size={size} tone={tone} />
    </Pressable>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label: string; ref?: Ref<TextInputInstance> }) {
  const c = useColors();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={c.faint}
      {...props}
      style={[{ minHeight: 48, borderWidth: 1, borderColor: c.lineStrong, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16, fontFamily: FONT.regular, color: c.ink, backgroundColor: c.canvas }, style]}
    />
  );
}

/** Top line of a screen. Screens opened from another one get a way back. */
export function Header({ title, back, close, children }: { title: string; back?: boolean; close?: boolean; children?: ReactNode }) {
  const c = useColors();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: c.canvas, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.lineStrong }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 54, paddingLeft: back ? 6 : 16, paddingRight: 8, gap: 4 }}>
        {back && <IconButton icon="arrow-left" label={t("back")} tone="ink" onPress={leave} />}
        <Txt accessibilityRole="header" size={17} weight="semibold" numberOfLines={1} style={{ flex: 1 }}>{title}</Txt>
        {children}
        {close && <IconButton icon="x" label={t("close")} tone="ink" onPress={leave} />}
      </View>
    </View>
  );
}

export function Notice({ tone = "neutral", title, children, action }: { tone?: "neutral" | "live" | "bad"; title?: string; children?: ReactNode; action?: ReactNode }) {
  const c = useColors();
  const look = { neutral: [c.side, c.line], live: [c.liveSoft, c.live], bad: [c.badSoft, c.bad] }[tone];
  return (
    <View accessibilityRole={tone === "bad" ? "alert" : undefined} style={{ backgroundColor: look[0], borderColor: look[1], borderWidth: 1, borderRadius: 12, padding: 14, gap: 4 }}>
      {title && <Txt weight="medium">{title}</Txt>}
      {typeof children === "string" ? <Txt size={14} tone="muted">{children}</Txt> : children}
      {action && <View style={{ marginTop: 8, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{action}</View>}
    </View>
  );
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ alignItems: "center", paddingHorizontal: 32, paddingVertical: 56, gap: 6 }}>
      <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: c.raise, alignItems: "center", justifyContent: "center", marginBottom: 8 }}><Icon name={icon} size={21} /></View>
      <Txt weight="medium" style={{ textAlign: "center" }}>{title}</Txt>
      {children && <Txt size={14} tone="muted" style={{ textAlign: "center" }}>{children}</Txt>}
    </View>
  );
}

/** A panel that slides up from the bottom. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose(): void; children: ReactNode }) {
  const c = useColors();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable accessibilityLabel={t("close")} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.45)" }]} />
        <View accessibilityViewIsModal style={{ backgroundColor: c.canvas, borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: "80%", width: "100%", maxWidth: 560, alignSelf: "center", paddingBottom: Math.max(insets.bottom, 12) }}>
          <Txt accessibilityRole="header" weight="semibold" size={16} style={{ paddingHorizontal: 18, paddingTop: 18, paddingBottom: 8 }}>{title}</Txt>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 8 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** One choice in a sheet. */
export function Option({ title, detail, selected, icon, onPress }: { title: string; detail?: string; selected?: boolean; icon?: IconName; onPress(): void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${title}. ${detail}` : title} accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 12, padding: 11, minHeight: 50, backgroundColor: pressed ? c.raise : "transparent" })}>
      {icon && <Icon name={icon} tone="ink" />}
      <View style={{ flex: 1 }}>
        <Txt weight="medium">{title}</Txt>
        {detail ? <Txt size={13} tone="muted">{detail}</Txt> : null}
      </View>
      {selected && <Icon name="check" tone="ink" />}
    </Pressable>
  );
}
