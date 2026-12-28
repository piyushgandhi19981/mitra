import { login, loginSchema } from "@/server/auth/service";
import { json, publicRoute } from "@/server/http/handler";
import { signedIn } from "@/server/http/session-cookie";

export const POST = publicRoute({ body: loginSchema }, async ({ request, body, meta }) => signedIn(request, json, await login(body, meta), body.client));
