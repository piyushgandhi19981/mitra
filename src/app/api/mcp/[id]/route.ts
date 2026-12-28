import { idParam, route } from "@/server/http/handler";
import { mcpUpdateSchema, mcpView, removeServer, updateServer } from "@/server/mcp/service";

export const PATCH = route({ params: idParam, body: mcpUpdateSchema, rate: "keys" }, async ({ auth, params, body, meta }) => mcpView(await updateServer(auth.user.id, params.id, body, meta)));
export const DELETE = route({ params: idParam }, async ({ auth, params, meta }) => removeServer(auth.user.id, params.id, meta));
