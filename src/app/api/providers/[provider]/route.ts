import { z } from "zod";
import { disconnectProvider, updateConnection, updateConnectionSchema } from "@/server/gateway/providers";
import { providerViews } from "@/server/gateway/views";
import { route } from "@/server/http/handler";

const params = z.object({ provider: z.string().regex(/^[a-z]{2,20}$/) });

export const PATCH = route({ params, body: updateConnectionSchema }, async ({ auth, params, body, meta }) => {
  await updateConnection(auth.user.id, params.provider, body, meta);
  return { providers: await providerViews(auth.user.id) };
});

export const DELETE = route({ params }, async ({ auth, params, meta }) => {
  await disconnectProvider(auth.user.id, params.provider, meta);
  return { providers: await providerViews(auth.user.id) };
});
