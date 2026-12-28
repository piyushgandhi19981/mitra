import { route } from "@/server/http/handler";
import { searchConversations } from "@/server/memory/service";

export const GET = route({}, async ({ auth, request }) => ({ hits: await searchConversations(auth.user.id, (request.nextUrl.searchParams.get("q") ?? "").slice(0, 200)) }));
