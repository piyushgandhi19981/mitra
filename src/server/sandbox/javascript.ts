import "server-only";
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";

/**
 * Runs JavaScript written by a model in QuickJS, a separate engine compiled to WebAssembly. The code
 * sees only plain data that is copied in: no files, no network, no environment and no way back into
 * Mitra. Every run gets a fresh engine with limits on time, memory and output.
 */

const TIME_LIMIT_MS = 4_000;
const MEMORY_LIMIT_BYTES = 192 * 1024 * 1024;
const STACK_LIMIT_BYTES = 256 * 1024;
const MAX_LOG_CHARS = 8_000;
const MAX_RESULT_CHARS = 4_000_000;

export type SandboxResult = { ok: true; value: unknown; logs: string } | { ok: false; error: string; logs: string };

let variant: Promise<typeof import("@jitl/quickjs-singlefile-cjs-release-sync")> | undefined;

/** `code` is a function body: it may use `return`. Each entry of `data` becomes a global variable. */
export async function runJavascript(code: string, data: Record<string, unknown> = {}): Promise<SandboxResult> {
  variant ??= import("@jitl/quickjs-singlefile-cjs-release-sync");
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  const runtime = quickjs.newRuntime({ memoryLimitBytes: MEMORY_LIMIT_BYTES, maxStackSizeBytes: STACK_LIMIT_BYTES });
  const context = runtime.newContext();
  let logs = "";
  let broken = false;
  try {
    addConsole(context, (line) => {
      if (logs.length < MAX_LOG_CHARS) logs += `${line}\n`.slice(0, MAX_LOG_CHARS - logs.length);
    });
    for (const [name, value] of Object.entries(data)) {
      const text = context.newString(JSON.stringify(value) ?? "null");
      context.setProp(context.global, "__data", text);
      text.dispose();
      const loaded = context.evalCode(`globalThis[${JSON.stringify(name)}] = JSON.parse(__data); delete globalThis.__data;`);
      if (loaded.error) return { ok: false, error: describeError(context, loaded.error), logs };
      loaded.value.dispose();
    }

    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + TIME_LIMIT_MS));
    const outcome = context.evalCode(`JSON.stringify((function () {\n${asFunctionBody(code)}\n})(), (key, value) => typeof value === "bigint" ? value.toString() : value instanceof Map ? Object.fromEntries(value) : value instanceof Set ? [...value] : value)`, "code.js");
    if (outcome.error) return { ok: false, error: describeError(context, outcome.error), logs };
    const text: unknown = context.dump(outcome.value);
    outcome.value.dispose();
    if (typeof text !== "string") return { ok: true, value: undefined, logs };
    if (text.length > MAX_RESULT_CHARS) return { ok: false, error: "The result is too large. Return a summary or fewer rows.", logs };
    return { ok: true, value: JSON.parse(text), logs };
  } catch (error) {
    // The engine itself gave up, for example on endless recursion. It cannot be cleaned up and is simply dropped.
    broken = true;
    if (error instanceof RangeError) return { ok: false, error: "The code called itself too many times and was stopped.", logs };
    return { ok: false, error: "The code could not be run.", logs };
  } finally {
    if (!broken) {
      context.dispose();
      runtime.dispose();
    }
  }
}

/** Checks the syntax without running anything. Returns the error, or null when the code is fine. */
export async function checkSyntax(code: string): Promise<string | null> {
  variant ??= import("@jitl/quickjs-singlefile-cjs-release-sync");
  const quickjs = await newQuickJSWASMModuleFromVariant(variant);
  const context = quickjs.newContext();
  try {
    const isModule = /^\s*(import|export)\b/m.test(code);
    const outcome = context.evalCode(code, "code.js", { type: isModule ? "module" : "global", compileOnly: true });
    if (!outcome.error) {
      outcome.value.dispose();
      return null;
    }
    return describeError(context, outcome.error);
  } finally {
    context.dispose();
  }
}

/** A single expression such as "2 + 2" is returned, so small models do not have to remember `return`. */
function asFunctionBody(code: string): string {
  const trimmed = code.trim().replace(/;+$/, "");
  if (/\breturn\b/.test(trimmed)) return code;
  if (!/[;\n]/.test(trimmed) && !/^(const|let|var|if|for|while|function|class|throw|console)\b/.test(trimmed)) return `return (${trimmed});`;
  // Returns the last line when it is an expression, like a notebook does.
  const lines = trimmed.split("\n");
  const last = lines.at(-1)!;
  if (/^[\w$[{("'`]/.test(last) && !/^(const|let|var|if|for|while|function|class|throw|else|try|catch|console|\})/.test(last)) return [...lines.slice(0, -1), `return ${last}`].join("\n");
  return code;
}

function addConsole(context: QuickJSContext, write: (line: string) => void): void {
  const print = context.newFunction("log", (...values) => {
    write(values.map((handle) => {
      const value: unknown = context.dump(handle);
      return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
    }).join(" "));
  });
  const console = context.newObject();
  for (const name of ["log", "info", "warn", "error", "debug", "table"]) context.setProp(console, name, print);
  context.setProp(context.global, "console", console);
  print.dispose();
  console.dispose();
}

function describeError(context: QuickJSContext, handle: Parameters<QuickJSContext["dump"]>[0]): string {
  const error: unknown = context.dump(handle);
  handle.dispose();
  if (error === null || typeof error !== "object") return String(error);
  const { name = "Error", message = "", stack = "" } = error as { name?: string; message?: string; stack?: string };
  if (message === "interrupted") return `The code ran longer than ${TIME_LIMIT_MS / 1000} seconds and was stopped.`;
  if (/out of memory/i.test(message)) return "The code needed too much memory and was stopped.";
  const line = /code\.js:(\d+)/.exec(stack)?.[1];
  return `${name}: ${message}${line ? ` (line ${Math.max(1, Number(line) - 1)})` : ""}`;
}
