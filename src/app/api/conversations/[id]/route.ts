import { conversationDetail, conversationPatchSchema, deleteConversation, updateConversation } from "@/server/chat/service";
import { idParam, route } from "@/server/http/handler";

export const GET = route({ params: idParam }, async ({ auth, params }) => conversationDetail(auth.user.id, params.id));
export const PATCH = route({ params: idParam, body: conversationPatchSchema }, async ({ auth, params, body }) => updateConversation(auth.user.id, params.id, body));
export const DELETE = route({ params: idParam }, async ({ auth, params }) => deleteConversation(auth.user.id, params.id));
