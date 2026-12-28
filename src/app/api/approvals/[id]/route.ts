import { idParam, route } from "@/server/http/handler";
import { decide, decisionSchema } from "@/server/runs/control";

export const POST = route({ params: idParam, body: decisionSchema }, async ({ auth, params, body, meta }) => decide(auth.user.id, params.id, body.decision, meta));
