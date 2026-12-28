import { endSession } from "@/server/auth/sessions";
import { json, route } from "@/server/http/handler";
import { clearSessionCookie } from "@/server/http/session-cookie";
import { audit } from "@/server/security/audit";

export const POST = route({}, async ({ request, auth, meta }) => {
  await endSession(auth.user.id, auth.sessionId);
  await audit("logout", auth.user.id, {}, meta);
  const response = json({ ok: true });
  clearSessionCookie(request, response);
  return response;
});
