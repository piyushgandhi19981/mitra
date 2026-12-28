import { resetPassword, resetSchema } from "@/server/auth/service";
import { publicRoute } from "@/server/http/handler";

export const POST = publicRoute({ body: resetSchema }, async ({ body, meta }) => resetPassword(body, meta));
