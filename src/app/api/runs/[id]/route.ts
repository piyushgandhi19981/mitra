import { idParam, route } from "@/server/http/handler";
import { controlRun, controlSchema, getRun } from "@/server/runs/control";
import { runView } from "@/server/runs/views";

export const GET = route({ params: idParam }, async ({ auth, params }) => runView(await getRun(auth.user.id, params.id)));
/** Pause, resume or cancel. */
export const POST = route({ params: idParam, body: controlSchema }, async ({ auth, params, body }) => controlRun(auth.user.id, params.id, body));
