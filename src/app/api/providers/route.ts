import { connectProvider, connectSchema } from "@/server/gateway/providers";
import { REJECTED } from "@/server/gateway/catalog";
import { providerViews } from "@/server/gateway/views";
import { route } from "@/server/http/handler";

export const GET = route({}, async ({ auth }) => ({ providers: await providerViews(auth.user.id), rejected: REJECTED }));

export const POST = route({ body: connectSchema, rate: "keys" }, async ({ auth, body, meta }) => {
  await connectProvider(auth.user.id, body, meta);
  return { providers: await providerViews(auth.user.id) };
});
