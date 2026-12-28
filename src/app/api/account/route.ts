import { z } from "zod";
import { deleteAccount } from "@/server/auth/service";
import { json, route } from "@/server/http/handler";
import { clearSessionCookie } from "@/server/http/session-cookie";
import { audit } from "@/server/security/audit";

/** Deletes the account with everything in it. The password is asked again. */
export const DELETE = route({ body: z.object({ password: z.string().min(1, "Enter your password.").max(200) }) }, async ({ request, auth, body, meta }) => {
  await deleteAccount(auth, body.password);
  await audit("account.deleted", null, {}, meta);
  const response = json({ ok: true });
  clearSessionCookie(request, response);
  return response;
});
