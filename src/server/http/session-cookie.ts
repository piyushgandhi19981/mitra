import type { NextRequest, NextResponse } from "next/server";
import type { UserRow } from "../auth/sessions";
import { userView } from "../settings/service";

/**
 * Over HTTPS the cookie uses the `__Host-` prefix, which browsers only accept when it is Secure,
 * bound to this exact host and valid for the whole site.
 */
const SECURE_NAME = "__Host-mitra";
const LOCAL_NAME = "mitra_session";

export function isHttps(request: Pick<NextRequest, "headers" | "url">): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  return forwarded ? forwarded.split(",")[0]?.trim() === "https" : request.url.startsWith("https:");
}

export const sessionCookieNames = [SECURE_NAME, LOCAL_NAME] as const;

export function readSessionCookie(cookies: { get(name: string): { value: string } | undefined }): string | null {
  return cookies.get(SECURE_NAME)?.value ?? cookies.get(LOCAL_NAME)?.value ?? null;
}

function setSessionCookie(request: NextRequest, response: NextResponse, token: string, expires: Date): void {
  const secure = isHttps(request);
  response.cookies.set(secure ? SECURE_NAME : LOCAL_NAME, token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires });
}

export function clearSessionCookie(request: NextRequest, response: NextResponse): void {
  for (const name of sessionCookieNames) {
    response.cookies.set(name, "", { httpOnly: true, secure: name === SECURE_NAME, sameSite: "lax", path: "/", maxAge: 0 });
  }
}

/**
 * The answer to a successful sign-in. Browsers get an HttpOnly cookie and never see the token;
 * the mobile app gets the token itself and keeps it in the phone's secure storage.
 */
export function signedIn(
  request: NextRequest,
  json: (data: unknown) => NextResponse,
  { user, session }: { user: UserRow; session: { token: string; expiresAt: Date } },
  client: "web" | "mobile",
): NextResponse {
  if (client === "mobile") return json({ user: userView(user), token: session.token, expiresAt: session.expiresAt.toISOString() });
  const response = json({ user: userView(user) });
  setSessionCookie(request, response, session.token, session.expiresAt);
  return response;
}
