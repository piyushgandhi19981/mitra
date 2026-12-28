import { changePassword, changePasswordSchema } from "@/server/auth/service";
import { route } from "@/server/http/handler";

export const POST = route({ body: changePasswordSchema }, async ({ auth, body, meta }) => changePassword(auth, body, meta));
