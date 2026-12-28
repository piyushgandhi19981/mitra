import { connectWithToken, disconnectGithub, githubTokenSchema, startGithubLogin } from "@/server/github/connection";
import { publicOrigin, route } from "@/server/http/handler";
import { integrationsView } from "@/server/integrations/service";

export const PUT = route({ body: githubTokenSchema, rate: "keys" }, async ({ auth, body, meta }) => {
  await connectWithToken(auth.user.id, body.token, meta);
  return integrationsView(auth.user.id);
});

/** Starts the sign-in through GitHub and returns the address to open. */
export const POST = route({ rate: "keys" }, async ({ auth, request }) => ({ url: await startGithubLogin(auth.user.id, `${publicOrigin(request)}/api/integrations/github/callback`) }));

export const DELETE = route({}, async ({ auth, meta }) => {
  await disconnectGithub(auth.user.id, meta);
  return integrationsView(auth.user.id);
});
