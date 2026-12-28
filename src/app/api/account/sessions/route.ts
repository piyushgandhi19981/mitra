import { z } from "zod";
import { endAllSessions, endSession, listSessions } from "@/server/auth/sessions";
import { route } from "@/server/http/handler";
import { audit } from "@/server/security/audit";

export const GET = route({}, async ({ auth }) => ({ sessions: await listSessions(auth.user.id, auth.sessionId) }));

/** Signs out one device, or all others. */
export const POST = route({ body: z.object({ end: z.string().max(100) }) }, async ({ auth, body, meta }) => {
  if (body.end === "others") await endAllSessions(auth.user.id, auth.sessionId);
  else await endSession(auth.user.id, body.end);
  await audit("session.revoked", auth.user.id, { all: body.end === "others" }, meta);
  return { sessions: await listSessions(auth.user.id, auth.sessionId) };
});
