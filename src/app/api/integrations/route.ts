import { route } from "@/server/http/handler";
import { integrationsView } from "@/server/integrations/service";

export const GET = route({}, async ({ auth }) => integrationsView(auth.user.id));
