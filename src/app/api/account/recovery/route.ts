import { z } from "zod";
import { confirmPassword } from "@/server/auth/service";
import { recoveryCode } from "@/server/auth/recovery";
import { route } from "@/server/http/handler";

/** Shows the recovery code again. It could take over the account, so the password is asked first. */
export const POST = route({ body: z.object({ password: z.string().min(1, "Enter your password.").max(200) }) }, async ({ auth, body }) => {
  await confirmPassword(auth.user, body.password);
  return { recoveryCode: recoveryCode(auth.user) };
});
