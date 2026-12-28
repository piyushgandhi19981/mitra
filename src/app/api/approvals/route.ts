import { route } from "@/server/http/handler";
import { pendingApprovals } from "@/server/runs/control";

export const GET = route({}, async ({ auth }) => ({ approvals: await pendingApprovals(auth.user.id) }));
