/* eslint-disable no-console -- this is the one place allowed to write to the console */
import { redactObject, redactSecrets } from "./security/redact";

type Level = "info" | "warn" | "error";

function write(level: Level, message: string, fields?: Record<string, unknown>) {
  const entry = { level, message: redactSecrets(message), ...(redactObject(fields ?? {}) as object) };
  console[level](JSON.stringify(entry));
}

/** Structured logger. Everything passes through secret redaction first. */
export const log = {
  info: (message: string, fields?: Record<string, unknown>) => write("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write("warn", message, fields),
  error: (message: string, error?: unknown, fields?: Record<string, unknown>) =>
    write("error", message, {
      ...fields,
      error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack?.split("\n").slice(0, 6).join("\n") } : error,
    }),
};
