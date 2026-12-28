import { z } from "zod";
import { route } from "@/server/http/handler";
import { rename, settingsSchema, updateSettings, userView } from "@/server/settings/service";

export const GET = route({}, async ({ auth }) => userView(auth.user));

const patchSchema = z.object({ name: z.string().trim().min(1, "Enter your name.").max(80).optional(), settings: settingsSchema.optional() }).strict();

export const PATCH = route({ body: patchSchema }, async ({ auth, body }) => {
  const named = body.name ? await rename(auth.user, body.name) : auth.user;
  const settings = body.settings ? await updateSettings(named, body.settings) : undefined;
  return { ...userView(named), ...(settings ? { settings } : {}) };
});
