import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { oauthStates } from "../db/schema";
import { githubOAuth } from "../env";
import { AppError } from "../errors";
import { userAgent } from "../integrations/http";
import { audit, type RequestMeta } from "../security/audit";
import { decryptSecret, encryptSecret, randomToken, sha256 } from "../security/crypto";
import { restrictedFetch, safeFetch } from "../security/safe-fetch";
import { deleteCredential, readCredential, saveCredential } from "../security/vault";

/**
 * Connecting GitHub, always read-only. Either with a personal token, or with GitHub's own sign-in when
 * the owner has registered an app. Neither can be used to change a repository through Mitra.
 */

const SERVICE = "github";
const API_HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
const STATE_LIFETIME_MS = 10 * 60_000;

const storedToken = z.object({ access: z.string(), refresh: z.string().optional(), expiresAt: z.number().optional() });
type StoredToken = z.infer<typeof storedToken>;

export const githubTokenSchema = z.object({ token: z.string().trim().min(20, "This token looks too short.").max(300) });

export async function connectWithToken(userId: string, token: string, request: RequestMeta): Promise<void> {
  const { login, scopes } = await whoIs(token);
  // Older tokens cannot be limited to reading private code, so only ones without extra rights are accepted.
  if (scopes) throw new AppError("token_too_powerful", "This token can change your repositories. Please create a fine-grained token with read-only access instead.", 422);
  await saveCredential(userId, SERVICE, { secret: JSON.stringify({ access: token } satisfies StoredToken), hint: login, meta: { method: "token" } });
  await audit("github.connected", userId, { method: "token", login }, request);
}

export async function disconnectGithub(userId: string, request: RequestMeta): Promise<void> {
  if (await deleteCredential(userId, SERVICE)) await audit("github.disconnected", userId, {}, request);
}

export async function githubStatus(userId: string): Promise<{ connected: boolean; method: "token" | "oauth" | null; hint: string | null; oauthAvailable: boolean }> {
  const saved = await readCredential(userId, SERVICE);
  return { connected: saved !== null, method: saved ? (saved.meta.method === "oauth" ? "oauth" : "token") : null, hint: saved?.hint ?? null, oauthAvailable: githubOAuth() !== null };
}

/** The token for API requests, renewed when it is about to expire. Null when GitHub is not connected. */
export async function githubToken(userId: string): Promise<string | null> {
  const saved = await readCredential(userId, SERVICE);
  if (!saved) return null;
  const token = storedToken.parse(JSON.parse(saved.open()));
  if (!token.expiresAt || token.expiresAt > Date.now() + 60_000) return token.access;
  if (!token.refresh) throw new AppError("reconnect_github", "The GitHub connection has expired. Please connect it again in Settings → Tools.", 409);
  const renewed = await requestToken({ grant_type: "refresh_token", refresh_token: token.refresh });
  await saveCredential(userId, SERVICE, { secret: JSON.stringify(renewed), hint: saved.hint, meta: saved.meta });
  return renewed.access;
}

async function whoIs(token: string): Promise<{ login: string; scopes: string }> {
  const response = await safeFetch("https://api.github.com/user", { headers: { ...API_HEADERS, "User-Agent": userAgent(), Authorization: `Bearer ${token}` }, timeoutMs: 12_000 });
  if (response.status === 401) throw new AppError("invalid_key", "GitHub did not accept this token. Please copy it again.", 422);
  if (response.status >= 400) throw new AppError("unreachable", "GitHub could not check this token right now. Please try again.", 502);
  const { login } = z.object({ login: z.string() }).parse(JSON.parse(response.body.toString("utf8")));
  return { login, scopes: response.headers.get("x-oauth-scopes")?.trim() ?? "" };
}

/* --------------------------------------------- sign-in through GitHub */

const requireOAuth = () => githubOAuth() ?? (() => { throw new AppError("not_configured", "Signing in through GitHub is not set up here. Use a token instead.", 409); })();

/** Starts the sign-in. The random state ties the answer to this user, PKCE ties it to this request. */
export async function startGithubLogin(userId: string, redirectUri: string): Promise<string> {
  const { clientId } = requireOAuth();
  const [state, verifier] = [randomToken(), randomToken(48)];
  const db = await getDb();
  await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
  await db.insert(oauthStates).values({ stateHash: sha256(state), userId, verifier: encryptSecret(verifier, `oauth:${userId}`), expiresAt: new Date(Date.now() + STATE_LIFETIME_MS) });
  const url = new URL("https://github.com/login/oauth/authorize");
  // No scope is requested, which limits the connection to public information.
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }).toString();
  return url.toString();
}

export async function finishGithubLogin(userId: string, input: { code: string; state: string }, redirectUri: string, request: RequestMeta): Promise<void> {
  const db = await getDb();
  // Deleting and reading in one statement makes every state usable once.
  const [row] = await db
    .delete(oauthStates)
    .where(and(eq(oauthStates.stateHash, sha256(input.state)), eq(oauthStates.userId, userId), gt(oauthStates.expiresAt, new Date())))
    .returning();
  if (!row) throw new AppError("bad_state", "This sign-in link is no longer valid. Please start again.", 400);
  const token = await requestToken({ code: input.code, redirect_uri: redirectUri, code_verifier: decryptSecret(row.verifier, `oauth:${userId}`) });
  const { login } = await whoIs(token.access);
  await saveCredential(userId, SERVICE, { secret: JSON.stringify(token), hint: login, meta: { method: "oauth" } });
  await audit("github.connected", userId, { method: "oauth", login }, request);
}

const tokenReply = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number().optional() });

async function requestToken(input: Record<string, string>): Promise<StoredToken> {
  const { clientId, clientSecret } = requireOAuth();
  const response = await restrictedFetch({})("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...input }),
    signal: AbortSignal.timeout(15_000),
  });
  const reply = tokenReply.safeParse(await response.json().catch(() => null));
  if (!reply.success) throw new AppError("reconnect_github", "GitHub did not complete the sign-in. Please connect it again.", 409);
  const { access_token: access, refresh_token: refresh, expires_in: seconds } = reply.data;
  return { access, refresh, expiresAt: seconds ? Date.now() + seconds * 1000 : undefined };
}

export { API_HEADERS };
