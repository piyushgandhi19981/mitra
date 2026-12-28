import { register, registerSchema } from "@/server/auth/service";
import { json, publicRoute } from "@/server/http/handler";
import { signedIn } from "@/server/http/session-cookie";

export const POST = publicRoute({ body: registerSchema }, async ({ request, body, meta }) => signedIn(request, json, await register(body, meta), body.client));
