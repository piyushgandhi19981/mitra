import "server-only";
import type { z } from "zod";
import { AppError } from "../errors";
import { userAgent, withQuery } from "../integrations/http";
import { safeFetch, type SafeFetchResult } from "../security/safe-fetch";
import { API_HEADERS, githubToken } from "./connection";

/** Read-only access to GitHub: this client can only send GET requests. */

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  accept?: string;
  signal: AbortSignal;
}

async function request(userId: string, path: string, options: RequestOptions): Promise<SafeFetchResult> {
  const token = await githubToken(userId);
  const response = await safeFetch(withQuery(`https://api.github.com${path}`, options.query ?? {}), {
    signal: options.signal,
    maxBytes: 6_000_000,
    headers: { ...API_HEADERS, "User-Agent": userAgent(), ...(options.accept ? { Accept: options.accept } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (response.status < 400) return response;
  const exhausted = response.headers.get("x-ratelimit-remaining") === "0" || response.status === 429;
  if (exhausted) {
    const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
    const minutes = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 60_000)) : 60;
    // Not marked as temporary: waiting an hour inside a tool call would help nobody.
    throw new AppError("github_limit", `GitHub's free limit is used up for about ${minutes} minutes.${token ? "" : " Connecting GitHub in Settings → Tools raises it from 60 to 5,000 requests an hour."}`, 429);
  }
  if (response.status === 401) throw new AppError("reconnect_github", "GitHub no longer accepts the saved connection. Please connect it again in Settings → Tools.", 409);
  if (response.status === 404) throw new AppError("not_found", `GitHub has nothing at this address.${token ? "" : " If it is private, connect GitHub in Settings → Tools."}`, 404);
  throw new AppError(response.status >= 500 ? "unreachable" : "failed", `GitHub could not answer (${response.status}).`, 502);
}

export async function github<Schema extends z.ZodType>(userId: string, path: string, schema: Schema, options: RequestOptions): Promise<z.output<Schema>> {
  const response = await request(userId, path, options);
  return schema.parse(JSON.parse(response.body.toString("utf8")));
}

export async function githubText(userId: string, path: string, options: RequestOptions): Promise<{ text: string; truncated: boolean }> {
  const response = await request(userId, path, { accept: "application/vnd.github.raw+json", ...options });
  return { text: response.body.toString("utf8"), truncated: response.truncated };
}

/** Accepts "owner/name" and any github.com address of a repository. */
export function parseRepository(input: string): string {
  const match = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:[/?#].*)?$/.exec(input.trim());
  if (!match || match[2] === "." || match[2] === "..") throw new AppError("bad_request", 'Name the repository as "owner/name".');
  return `${match[1]}/${match[2]}`;
}

/** Escapes a path inside a repository. Steps upwards are refused, so it cannot reach another API address. */
export function encodePath(path: string): string {
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (parts.includes("..")) throw new AppError("bad_request", "This is not a valid path.");
  return parts.map(encodeURIComponent).join("/");
}
