import { useSyncExternalStore } from "react";
import type { Locale, SetupView, UserView } from "@shared/types";
import { api, ApiFailure, setConnection, whenExpired } from "./api";
import { clearCache } from "./load";
import { forgetRuns } from "./live-runs";
import { readAddress } from "./server-address";
import { storage } from "./storage";
import type { TextKey } from "./text";
import { clearDownloads } from "./transfer";

/** Who is signed in. Kept in the encrypted storage of the phone. */
interface Account {
  address: string;
  token: string;
  name: string;
  email: string;
}

export interface Session {
  status: "loading" | "out" | "in";
  account: Account | null;
  /** Filled in on the sign-in screen after signing out. */
  lastAddress: string;
  locale: Locale;
  /** Why the user has to sign in again. */
  notice: TextKey | null;
}

const LOCALES: readonly Locale[] = ["en", "hi", "hinglish"];
const phoneLocale: Locale = Intl.DateTimeFormat().resolvedOptions().locale.startsWith("hi") ? "hi" : "en";

let state: Session = { status: "loading", account: null, lastAddress: "", locale: phoneLocale, notice: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<Session>): void => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useSession = (): Session => useSyncExternalStore(subscribe, () => state, () => state);

export async function loadSession(): Promise<void> {
  clearDownloads();
  const [saved, lastAddress, locale] = await Promise.all([storage.get("account"), storage.get("address"), storage.get("locale")]);
  const known = LOCALES.find((entry) => entry === locale) ?? phoneLocale;
  let account: Account | null = null;
  try {
    account = saved ? (JSON.parse(saved) as Account) : null;
  } catch {
    // Unreadable after a restore to another phone: sign in again.
  }
  if (!account || !("address" in readAddress(account.address))) return set({ status: "out", lastAddress: lastAddress ?? "", locale: known });
  setConnection(account);
  set({ status: "in", account, lastAddress: account.address, locale: known });
  // The name or language may have changed on the website.
  void api<UserView>("/api/me").then((user) => remember(account, user)).catch(() => undefined);
}

async function remember(account: Account, user: UserView): Promise<void> {
  if (state.account?.token !== account.token) return;
  const next = { ...account, name: user.name, email: user.email };
  set({ account: next, locale: user.settings.locale });
  await Promise.all([storage.set("account", JSON.stringify(next)), storage.set("locale", user.settings.locale)]);
}

export async function signIn(address: string, email: string, password: string): Promise<void> {
  setConnection({ address, token: null });
  const setup = await api<Partial<SetupView>>("/api/setup");
  if (typeof setup.ready !== "boolean") throw new ApiFailure("notMitra", 0, "notMitra");
  if (!setup.ready) throw new ApiFailure("notReady", 0, "notReady");
  if (setup.registration === "first_run") throw new ApiFailure("noAccountYet", 0, "noAccountYet");
  const { token, user } = await api<{ token: string; user: UserView }>("/api/auth/login", { method: "POST", body: { email, password, client: "mobile" } });
  const account: Account = { address, token, name: user.name, email: user.email };
  await Promise.all([storage.set("account", JSON.stringify(account)), storage.set("address", address), storage.set("locale", user.settings.locale)]);
  setConnection(account);
  set({ status: "in", account, lastAddress: address, locale: user.settings.locale, notice: null });
}

/** Removes everything of this account from the phone. */
async function leave(notice: TextKey | null): Promise<void> {
  setConnection(null);
  forgetRuns();
  clearCache();
  clearDownloads();
  set({ status: "out", account: null, notice });
  await storage.remove("account");
}

export async function signOut(): Promise<void> {
  // Without a connection the phone still forgets the account. The website can end the session later.
  await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  await leave(null);
}

whenExpired(() => void leave("signedOut"));

export async function setLocale(locale: Locale): Promise<void> {
  const before = state.locale;
  set({ locale });
  await storage.set("locale", locale);
  if (state.status !== "in") return;
  try {
    await api("/api/me", { method: "PATCH", body: { settings: { locale } } });
  } catch (error) {
    set({ locale: before });
    await storage.set("locale", before);
    throw error;
  }
}
