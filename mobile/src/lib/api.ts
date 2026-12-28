import { fetch } from "expo/fetch";
import type { ApiError } from "@shared/types";
import type { TextKey } from "./text";

/** A problem with words for the user: the server's own message, or a text of the app. */
export class ApiFailure extends Error {
  constructor(message: string, readonly status: number, readonly text: TextKey | null = null) {
    super(message);
  }
}

const local = (text: TextKey, status = 0) => new ApiFailure(text, status, text);

export interface Connection {
  address: string;
  token: string | null;
}

let connection: Connection | null = null;
let onExpired: () => void = () => undefined;

export const setConnection = (next: Connection | null): void => void (connection = next);
export const getConnection = (): Connection | null => connection;
export const whenExpired = (callback: () => void): void => void (onExpired = callback);

export const authorization = (): Record<string, string> => (connection?.token ? { Authorization: `Bearer ${connection.token}` } : {});

interface Init {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer> | Blob;
  signal?: AbortSignal;
  /** Give up when no answer arrives in this time. */
  timeoutMs?: number;
}

export async function request(path: string, { method = "GET", headers, body, signal, timeoutMs = 45_000 }: Init = {}) {
  const used = connection;
  if (!used) throw local("signedOut", 401);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeoutMs);
  let response;
  try {
    // Never follows a redirect: the password and the token go to this one address only.
    response = await fetch(used.address + path, { method, body, signal: controller.signal, redirect: "manual", credentials: "omit", headers: { Accept: "application/json", ...headers, ...authorization() } });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw local("offline");
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  if (response.status === 0 || (response.status >= 300 && response.status < 400)) throw local("redirected", 300);
  const data = (await response.json().catch(() => null)) as Partial<ApiError> | null;
  if (response.status === 401 && used.token && used === connection) onExpired();
  if (data?.error?.message) throw new ApiFailure(data.error.message, response.status);
  throw local(response.status >= 500 ? "unavailable" : response.status === 404 ? "notMitra" : "unexpected", response.status);
}

export async function api<T>(path: string, { method, body, signal }: { method?: Init["method"]; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const response = await request(path, {
    method, signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  try {
    return (await response.json()) as T;
  } catch {
    throw local("notMitra");
  }
}
