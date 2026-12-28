import { Platform, useColorScheme } from "react-native";

/** The same colours as the web app. Marigold ("live") only ever means "Mitra is at work here". */
const light = {
  canvas: "#ffffff", side: "#f7f6f4", raise: "#f1efec", line: "#e6e3df", lineStrong: "#cdc8c2",
  ink: "#1c1917", muted: "#57524d", faint: "#6f6962",
  live: "#e08a1e", liveInk: "#8f530a", liveSoft: "#fdf2e0",
  good: "#2c7345", goodSoft: "#e7f3ea", bad: "#b0271f", badSoft: "#fcecea",
};

export type Colors = typeof light;

const dark: Colors = {
  canvas: "#171513", side: "#1d1b18", raise: "#292522", line: "#35302c", lineStrong: "#514a43",
  ink: "#f4f1ed", muted: "#c0b8af", faint: "#a0978e",
  live: "#eb9a33", liveInk: "#f4b968", liveSoft: "#33250f",
  good: "#82c696", goodSoft: "#1a2c1f", bad: "#f3978f", badSoft: "#3a1d1a",
};

export const useColors = (): Colors => (useColorScheme() === "dark" ? dark : light);

export const FONT = {
  regular: "Geist_400Regular",
  medium: "Geist_500Medium",
  semibold: "Geist_600SemiBold",
  mono: Platform.select({ android: "monospace", ios: "Menlo", default: "ui-monospace, monospace" }),
};
