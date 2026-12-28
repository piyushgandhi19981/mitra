/** An error that is safe to show to the user. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what = "Item") => new AppError("not_found", `${what} was not found.`, 404);
export const forbidden = (message = "You do not have access to this.") => new AppError("forbidden", message, 403);
export const unauthorized = () => new AppError("unauthorized", "Please sign in to continue.", 401);

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
