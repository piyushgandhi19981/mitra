import { listConversations } from "@/server/chat/service";
import { route } from "@/server/http/handler";

export const GET = route({}, async ({ auth }) => ({ conversations: await listConversations(auth.user.id) }));
