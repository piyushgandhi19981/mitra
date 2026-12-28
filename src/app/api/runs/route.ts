import { route } from "@/server/http/handler";
import { listRuns } from "@/server/runs/control";

export const GET = route({}, async ({ auth }) => ({ runs: await listRuns(auth.user.id) }));
