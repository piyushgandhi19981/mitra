import "server-only";
import { AppError } from "../errors";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch";

/** Requests to the free public services Mitra uses. None of them can bill anyone. */

export function userAgent(): string {
  // Wikipedia and others ask for a contact address. It is only sent when the owner sets one.
  const contact = process.env.MITRA_CONTACT_URL?.trim();
  return `MITRA/1.0 (${contact && /^https?:\/\/\S+$/.test(contact) ? contact : "personal assistant; self-hosted"})`;
}

export function withQuery(base: string, query: Record<string, string | number | undefined>): string {
  const url = new URL(base);
  for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
  return url.toString();
}

/** Reads JSON from a service and turns every failure into a message a person can understand. */
export async function getJson<T>(service: string, url: string, options: SafeFetchOptions = {}): Promise<T> {
  const response = await safeFetch(url, { timeoutMs: 15_000, maxBytes: 8_000_000, ...options, headers: { "User-Agent": userAgent(), Accept: "application/json", ...options.headers } });
  if (response.status === 429) throw new AppError("rate_limited", `${service} is busy right now. Try again in a minute.`, 429);
  if (response.status === 404) throw new AppError("not_found", `${service} has nothing for this request.`, 404);
  if (response.status >= 400) throw new AppError(response.status >= 500 ? "unreachable" : "failed", `${service} did not accept the request (${response.status}).`, 502);
  try {
    return JSON.parse(response.body.toString("utf8")) as T;
  } catch {
    throw new AppError("unreachable", `${service} sent an unreadable answer.`, 502);
  }
}
