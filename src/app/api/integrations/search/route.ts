import { route } from "@/server/http/handler";
import { integrationsView, removeSearchKey, saveSearchKey, searchKeySchema } from "@/server/integrations/service";

export const PUT = route({ body: searchKeySchema, rate: "keys" }, async ({ auth, body, meta }) => {
  await saveSearchKey(auth.user.id, body.key, meta);
  return integrationsView(auth.user.id);
});

export const DELETE = route({}, async ({ auth, meta }) => {
  await removeSearchKey(auth.user.id, meta);
  return integrationsView(auth.user.id);
});
