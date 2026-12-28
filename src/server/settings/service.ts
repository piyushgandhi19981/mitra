import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_SETTINGS, type UserSettings, type UserView } from "@/shared/types";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import type { UserRow } from "../auth/sessions";

const locale = z.enum(["en", "hi", "hinglish"]);

function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const settingsSchema = z
  .object({
    locale,
    replyLanguage: z.union([z.literal("auto"), locale]),
    theme: z.enum(["system", "light", "dark"]),
    timezone: z.string().max(64).refine(isTimezone, "Unknown time zone"),
    memoryEnabled: z.boolean(),
    memorySuggestions: z.boolean(),
    autoSwitchModels: z.boolean(),
    defaultModel: z.string().max(200).regex(/^(auto|[a-z0-9-]+\/.+)$/),
    customInstructions: z.string().max(2000),
  })
  .partial()
  .strict();

export const settingsOf = (user: Pick<UserRow, "settings">): UserSettings => ({ ...DEFAULT_SETTINGS, ...user.settings });

export const userView = (user: UserRow): UserView => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  settings: settingsOf(user),
});

export async function updateSettings(user: UserRow, patch: Partial<UserSettings>): Promise<UserSettings> {
  const settings = { ...user.settings, ...patch };
  const db = await getDb();
  await db.update(users).set({ settings }).where(eq(users.id, user.id));
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function rename(user: UserRow, name: string): Promise<UserRow> {
  const db = await getDb();
  await db.update(users).set({ name }).where(eq(users.id, user.id));
  return { ...user, name };
}
