import { Linking } from "react-native";
import { notify } from "@/components/feedback";
import type { TextKey } from "./text";

/** Only ordinary web links leave the app, whatever a web page or a model wrote into an answer. */
export function safeUrl(url: string | undefined | null): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export function openLink(url: string, t: (key: TextKey) => string): void {
  const safe = safeUrl(url);
  if (safe) Linking.openURL(safe).catch(() => notify(t("linkFailed")));
  else notify(t("linkFailed"));
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
