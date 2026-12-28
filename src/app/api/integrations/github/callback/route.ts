import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/server/errors";
import { finishGithubLogin } from "@/server/github/connection";
import { publicOrigin, route } from "@/server/http/handler";
import { log } from "@/server/log";

const query = z.object({ code: z.string().min(5).max(200), state: z.string().min(20).max(200) });

/** GitHub sends the user back here. The state is checked against the signed-in user before anything is saved. */
export const GET = route({ rate: "keys" }, async ({ auth, request, meta }) => {
  const origin = publicOrigin(request);
  const back = (result: string) => NextResponse.redirect(`${origin}/settings/tools?github=${result}`, 303);
  const input = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!input.success) return back("cancelled");
  try {
    await finishGithubLogin(auth.user.id, input.data, `${origin}/api/integrations/github/callback`, meta);
    return back("connected");
  } catch (error) {
    if (!(error instanceof AppError)) log.error("GitHub sign-in failed", error);
    return back("failed");
  }
});
