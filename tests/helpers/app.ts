import { NextRequest } from "next/server";
import { POST as signup } from "@/app/api/auth/signup/route";
import { getDb } from "@/server/db/client";
import { rateLimits } from "@/server/db/schema";

/** Calls the real API handlers the way a browser or the mobile app does, without starting a server. */

export const SITE = "http://localhost:3000";
export const PASSWORD = "river lamp orchid 42";

type Handler = (request: NextRequest, args?: { params: Promise<Record<string, string>> }) => Promise<Response>;

export interface CallOptions {
  method?: string;
  body?: unknown;
  bytes?: Uint8Array;
  /** Signs in like the mobile app. */
  token?: string;
  /** Signs in like a browser. */
  cookie?: string;
  /** Extra or replaced headers; null removes one. */
  headers?: Record<string, string | null>;
  params?: Record<string, string>;
  query?: string;
}

export interface Answer {
  status: number;
  headers: Headers;
  text: string;
  // Tests read many different shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

export async function call(handler: Handler, options: CallOptions = {}): Promise<Answer> {
  const method = options.method ?? (options.body !== undefined ? "POST" : "GET");
  const headers = new Headers({ host: "localhost:3000" });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  else {
    headers.set("origin", SITE);
    headers.set("sec-fetch-site", "same-origin");
    if (options.cookie) headers.set("cookie", options.cookie);
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  const body = options.bytes ? Buffer.from(options.bytes) : options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  const request = new NextRequest(`${SITE}/api/test${options.query ?? ""}`, { method, headers, body });
  const response = await handler(request, { params: Promise.resolve(options.params ?? {}) });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Downloads are not JSON.
  }
  return { status: response.status, headers: response.headers, text, data };
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

let count = 0;

/** A signed-in user with an account of their own. */
export async function newUser(name = "Asha"): Promise<TestUser> {
  process.env.MITRA_ALLOW_SIGNUPS = "true";
  // Tests create more accounts than one address may create in an hour.
  await (await getDb()).delete(rateLimits);
  count += 1;
  const email = `${name.toLowerCase()}${count}@example.com`;
  const answer = await call(signup, { body: { email, name, password: PASSWORD, client: "mobile" }, headers: { origin: null, "sec-fetch-site": null } });
  if (answer.status !== 200) throw new Error(`Sign-up failed: ${answer.text}`);
  return { id: answer.data.user.id, email, token: answer.data.token };
}
