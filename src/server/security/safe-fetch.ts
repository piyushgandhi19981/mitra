import "server-only";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit, type Response as UndiciResponse } from "undici";
import { AppError } from "../errors";

/**
 * Fetches addresses chosen by a model, a web page or a user without letting them reach private
 * networks (SSRF). The address check happens inside the connection's own DNS lookup, so the address
 * that was checked is the address that is used, and every redirect is checked again.
 */

const MAX_REDIRECTS = 5;

export class BlockedAddressError extends AppError {
  constructor(message = "This address is not on the public internet, so Mitra will not open it.") {
    super("blocked_address", message, 403);
  }
}

export function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}

const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
      return callback(new BlockedAddressError() as unknown as NodeJS.ErrnoException, "", 0);
    }
    if (options.all) return (callback as unknown as (error: null, list: LookupAddress[]) => void)(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

const publicAgent = new Agent({ connect: { lookup: guardedLookup, timeout: 10_000 }, headersTimeout: 20_000, bodyTimeout: 30_000 });
const localAgent = new Agent({ connect: { timeout: 10_000 }, headersTimeout: 20_000, bodyTimeout: 30_000 });

export interface UrlRules {
  /** Allow addresses on this computer or network. Only for things the owner configured on a local install. */
  allowLocal?: boolean;
  /** Restrict to the standard web ports. */
  webPortsOnly?: boolean;
}

export function checkUrl(input: string, rules: UrlRules = {}): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AppError("bad_url", "This is not a valid web address.", 400);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new AppError("bad_url", "Only http and https addresses can be opened.", 400);
  if (url.username || url.password) throw new AppError("bad_url", "Addresses that contain a user name or password are not allowed.", 400);
  if (rules.allowLocal) return url;

  if (rules.webPortsOnly !== false && url.port && !["80", "443"].includes(url.port)) throw new BlockedAddressError("Only standard web ports can be opened.");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError();
  if (!isIP(host) && (!host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/.test(host))) throw new BlockedAddressError();
  return url;
}

export interface SafeFetchOptions extends UrlRules {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
}

export interface SafeFetchResult {
  /** Final address after redirects. */
  url: string;
  status: number;
  headers: Pick<Headers, "get">;
  contentType: string;
  body: Buffer;
  truncated: boolean;
}

export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const { maxBytes = 5_000_000, timeoutMs = 20_000 } = options;
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])]);
  let target = input;
  let headers = options.headers;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const url = checkUrl(target, options);
    const response = await request(url, { method: "GET", redirect: "manual", signal, headers }, options);
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = new URL(location, url);
      // A token meant for one site must never travel to the site it redirects to.
      if (next.origin !== url.origin) headers = withoutCredentials(headers);
      target = next.toString();
      continue;
    }
    const { body, truncated } = await readLimited(response, maxBytes);
    return { url: url.toString(), status: response.status, headers: response.headers, contentType: response.headers.get("content-type") ?? "", body, truncated };
  }
  throw new AppError("too_many_redirects", "This page redirects too many times.", 502);
}

const withoutCredentials = (headers: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !/^(authorization|cookie|x-api-key|proxy-authorization)$/i.test(name)));

/** A `fetch` replacement for libraries that talk to user-configured servers (MCP). Never follows redirects. */
export function restrictedFetch(rules: UrlRules): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = checkUrl(typeof input === "string" || input instanceof URL ? String(input) : input.url, { webPortsOnly: false, ...rules });
    return request(url, { ...(init as UndiciRequestInit), redirect: "error" }, rules);
  }) as unknown as typeof fetch;
}

async function request(url: URL, init: UndiciRequestInit, rules: UrlRules): Promise<UndiciResponse> {
  try {
    return await undiciFetch(url, { ...init, dispatcher: rules.allowLocal ? localAgent : publicAgent });
  } catch (error) {
    // undici wraps connection failures; surface our own block reason instead of "fetch failed".
    for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
      if (cause instanceof AppError) throw cause;
      if (cause.name === "TimeoutError") throw new AppError("timeout", `${url.hostname} took too long to answer.`, 504);
      if (cause.name === "AbortError") throw cause;
    }
    throw new AppError("unreachable", `${url.hostname} could not be reached.`, 502);
  }
}

async function readLimited(response: UndiciResponse, maxBytes: number): Promise<{ body: Buffer; truncated: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.body) return { body: Buffer.alloc(0), truncated: false };
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > maxBytes) return { body: Buffer.concat(chunks).subarray(0, maxBytes), truncated: true };
  }
  return { body: Buffer.concat(chunks), truncated: false };
}
