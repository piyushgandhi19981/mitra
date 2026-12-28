import { route } from "@/server/http/handler";
import { addServer, listServers, mcpServerSchema, mcpView } from "@/server/mcp/service";

export const GET = route({}, async ({ auth }) => ({ servers: (await listServers(auth.user.id)).map(mcpView) }));
export const POST = route({ body: mcpServerSchema, rate: "keys" }, async ({ auth, body, meta }) => mcpView(await addServer(auth.user.id, body, meta)));
