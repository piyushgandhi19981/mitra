import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { ApiError } from "@/shared/types";
import { readSession, type AuthContext } from "../auth/sessions";
import { isVercel, setupComplete } from "../env";
import { AppError, forbidden, unauthorized } from "../errors";
import { log } from "../log";
import type { RequestMeta } from "../security/audit";
import { keyedHash } from "../security/crypto";
import { rateLimit, type RateLimitRule } from "../security/rate-limit";
import { isHttps, readSessionCookie } from "./session-cookie";

/**
 * Every API route is built with `route()`. It applies, in this order and without exception:
 * setup check, same-origin check (CSRF), authentication, rate limit, input validation,
 * and safe error responses.
 */

const MAX_JSON_BYTES = 600_000;

interface Context<Body, Params> {
  request: NextRequest;
  auth: AuthContext;
  body: Body;
  params: Params;
  meta: RequestMeta;
}

interface Options<Body, Params> {
  body?: z.ZodType<Body>;
  params?: z.ZodType<Params>;
  rate?: RateLimitRule;
  /** Binary uploads read `request` themselves. */
  rawBody?: boolean;
}

type RouteArgs = { params: Promise<Record<string, string | string[] | undefined>> };
type Result = Response | object | null | undefined | void;

export function json(data: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(data ?? { ok: true }, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function requestMeta(request: NextRequest): RequestMeta {
  // Forwarding headers can be forged unless the platform in front of us sets them.
  const ip = isVercel() ? (request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-real-ip") ?? "unknown") : "local";
  return { ipHash: keyedHash("ip", ip.split(",")[0]!.trim()), userAgent: request.headers.get("user-agent") ?? "" };
}

function credentialsFrom(request: NextRequest): { token: string | null; viaCookie: boolean } {
  const header = request.headers.get("authorization");
  if (header?.startsWith("Bearer ")) return { token: header.slice(7).trim(), viaCookie: false };
  return { token: readSessionCookie(request.cookies), viaCookie: true };
}

/**
 * Cookies are attached by the browser automatically, so a state-changing request that relies on one
 * must prove that it came from our own pages. Browsers set these headers; page scripts cannot forge them.
 */
export function assertSameOrigin(request: NextRequest): void {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") throw forbidden("This request came from another website and was blocked.");
  const origin = request.headers.get("origin");
  if (!origin) {
    if (site === "same-origin") return;
    throw forbidden("This request is missing its origin and was blocked.");
  }
  const host = publicHost(request);
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {
    // "null" or malformed origins fall through to the rejection below.
  }
  if (!host || originHost !== host) throw forbidden("This request came from another website and was blocked.");
}

/** The host the browser used. Forwarding headers only count where the platform sets them itself. */
const publicHost = (request: NextRequest) => (isVercel() ? request.headers.get("x-forwarded-host") : null) ?? request.headers.get("host");

export const publicOrigin = (request: NextRequest): string => `${isHttps(request) ? "https" : "http"}://${publicHost(request)}`;

const isMutation = (method: string) => !["GET", "HEAD", "OPTIONS"].includes(method);

/** Reads a request but stops as soon as it is larger than allowed, whatever size its headers claim. */
export async function readLimited(request: NextRequest, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new AppError("too_large", "This request is too large.", 413);
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader!.read()) {
    size += next.value.length;
    if (size > maxBytes) {
      await reader!.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  return bytes;
}

async function readBody<Body>(request: NextRequest, schema: z.ZodType<Body>): Promise<Body> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new AppError("bad_request", "Expected a JSON request.", 415);
  }
  const text = new TextDecoder().decode(await readLimited(request, MAX_JSON_BYTES));
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new AppError("bad_request", "The request could not be read.", 400);
  }
  return schema.parse(value);
}

function errorResponse(error: unknown, request: NextRequest): NextResponse {
  if (error instanceof AppError) {
    const response = json({ error: { code: error.code, message: error.message, details: error.details } } satisfies ApiError, { status: error.status });
    if (typeof error.details?.retryAfter === "number") response.headers.set("Retry-After", String(error.details.retryAfter));
    return response;
  }
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return json({ error: { code: "invalid_input", message: issue?.message ?? "Please check the form.", details: { field: issue?.path.join(".") } } } satisfies ApiError, { status: 422 });
  }
  log.error("Unhandled API error", error, { path: request.nextUrl.pathname, method: request.method });
  return json({ error: { code: "internal", message: "Something went wrong on our side. Please try again." } } satisfies ApiError, { status: 500 });
}

async function parseParams<Params>(args: RouteArgs | undefined, schema?: z.ZodType<Params>): Promise<Params> {
  const raw = (await args?.params) ?? {};
  return schema ? schema.parse(raw) : (raw as Params);
}

/** A route that needs a signed-in user. */
export function route<Body = undefined, Params = Record<string, string>>(
  options: Options<Body, Params>,
  handler: (context: Context<Body, Params>) => Promise<Result>,
) {
  return async (request: NextRequest, args?: RouteArgs): Promise<Response> => {
    try {
      if (!setupComplete()) throw new AppError("setup_required", "Mitra is not fully set up yet. Open the app to finish setup.", 503);
      const { token, viaCookie } = credentialsFrom(request);
      if (viaCookie && isMutation(request.method)) assertSameOrigin(request);
      const auth = token ? await readSession(token) : null;
      if (!auth) throw unauthorized();
      await rateLimit(options.rate ?? "api", auth.user.id);
      const params = await parseParams(args, options.params);
      const body = options.body ? await readBody(request, options.body) : (undefined as Body);
      const result = await handler({ request, auth, body, params, meta: requestMeta(request) });
      return result instanceof Response ? result : json(result);
    } catch (error) {
      return errorResponse(error, request);
    }
  };
}

/** A route used before sign-in (login, first-run setup). Browser callers still need a same-origin request. */
export function publicRoute<Body = undefined>(
  options: { body?: z.ZodType<Body>; allowIncompleteSetup?: boolean },
  handler: (context: { request: NextRequest; body: Body; meta: RequestMeta }) => Promise<Result>,
) {
  return async (request: NextRequest): Promise<Response> => {
    try {
      if (!options.allowIncompleteSetup && !setupComplete()) {
        throw new AppError("setup_required", "Mitra is not fully set up yet. Open the app to finish setup.", 503);
      }
      const body = options.body ? await readBody(request, options.body) : (undefined as Body);
      const fromApp = (body as { client?: string } | undefined)?.client === "mobile" && !request.headers.has("origin") && !request.headers.has("sec-fetch-site");
      if (isMutation(request.method) && !fromApp) assertSameOrigin(request);
      const meta = setupComplete() ? requestMeta(request) : { ipHash: "", userAgent: "" };
      const result = await handler({ request, body, meta });
      return result instanceof Response ? result : json(result);
    } catch (error) {
      return errorResponse(error, request);
    }
  };
}

export const idParam = z.object({ id: z.string().regex(/^[a-z]+_[0-9A-Za-z]{22}$/, "Unknown id") });
