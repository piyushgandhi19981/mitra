import { route } from "@/server/http/handler";
import { listAudit } from "@/server/security/audit";

export const GET = route({}, async ({ auth }) => ({ entries: await listAudit(auth.user.id) }));
