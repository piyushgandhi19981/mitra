import type { ApiError } from "@/shared/types";

export class ApiFailure extends Error {
  constructor(message: string, readonly code: string, readonly status: number, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

/** Turns an unsuccessful response into an error with the server's own message. */
export async function failureFrom(response: Response): Promise<ApiFailure> {
  const data = (await response.json().catch(() => null)) as ApiError | null;
  const message = data?.error.message ?? (response.status === 503 ? "Mitra is not reachable right now. Please try again in a few minutes." : "Something went wrong. Please try again.");
  return new ApiFailure(message, data?.error.code ?? "unknown", response.status, data?.error.details);
}

/** Loads the page anew, so that nothing of one account stays in memory when another one signs in. */
export function openFresh(path: string): void {
  window.location.assign(path);
}

/** Sends the browser's session cookie along automatically. A finished session leads back to the login page. */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiFailure("No connection. Please check your internet and try again.", "offline", 0);
  }
  if (response.ok) return response;
  if (response.status === 401 && !path.startsWith("/api/auth/")) openFresh("/login");
  throw await failureFrom(response);
}

export async function api<T = unknown>(path: string, { method = "GET", body, signal }: Options = {}): Promise<T> {
  const response = await request(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await response.json()) as T;
}

/** Really missing, as opposed to a bad connection or a busy server. */
export const isMissing = (error: unknown): boolean => error instanceof ApiFailure && error.status === 404;

export const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : "Something went wrong. Please try again.");

/** Saves a response as a file without leaving the page. */
export async function saveAs(response: Response, name: string): Promise<void> {
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
