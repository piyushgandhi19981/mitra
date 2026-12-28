import { chatSchema, startChat } from "@/server/chat/service";
import { route } from "@/server/http/handler";

export const POST = route({ body: chatSchema, rate: "chat" }, async ({ auth, body }) => startChat(auth.user.id, body));
