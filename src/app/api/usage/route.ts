import { route } from "@/server/http/handler";
import { settingsOf } from "@/server/settings/service";
import { usage } from "@/server/usage/service";

export const GET = route({}, async ({ auth }) => usage(auth.user.id, settingsOf(auth.user).timezone));
