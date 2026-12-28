import { recoveryCode } from "@/server/auth/recovery";
import { register, registerSchema } from "@/server/auth/service";
import { json, publicRoute } from "@/server/http/handler";
import { signedIn } from "@/server/http/session-cookie";

export const POST = publicRoute({ body: registerSchema }, async ({ request, body, meta }) => {
  const created = await register(body, meta);
  return signedIn(request, (data) => json({ ...(data as object), recoveryCode: recoveryCode(created.user) }), created, body.client);
});
