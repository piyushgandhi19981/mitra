import { describe, expect, it } from "vitest";
import { checkSyntax, runJavascript } from "@/server/sandbox/javascript";

/** Code written by a model runs in a separate engine without any way to reach the computer. */

describe("the code sandbox", () => {
  it("calculates with the data it was given", async () => {
    expect(await runJavascript("return rows.reduce((sum, row) => sum + row.amount, 0)", { rows: [{ amount: 2 }, { amount: 40 }] })).toMatchObject({ ok: true, value: 42 });
    expect(await runJavascript("console.log('hi'); return [...new Set([1, 1, 2])]")).toEqual({ ok: true, value: [1, 2], logs: "hi\n" });
  });

  it.each(["process", "require", "fetch", "XMLHttpRequest", "WebSocket", "Deno", "Bun", "module", "Buffer", "setTimeout", "WebAssembly"])("has no %s", async (name) => {
    expect(await runJavascript(`return typeof ${name}`)).toMatchObject({ ok: true, value: "undefined" });
  });

  it("cannot climb out through constructors or imports", async () => {
    expect(await runJavascript("return this.constructor.constructor('return typeof process')()")).toMatchObject({ value: "undefined" });
    expect((await runJavascript("return import('node:fs')")).ok && (await runJavascript("return import('node:fs')"))).not.toMatchObject({ value: expect.objectContaining({ readFileSync: expect.anything() }) });
    expect(await runJavascript("Object.prototype.polluted = 1; return 1")).toMatchObject({ ok: true });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("stops endless loops", async () => {
    const started = Date.now();
    expect(await runJavascript("while (true) {}")).toMatchObject({ ok: false });
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("stops code that eats memory or calls itself forever", async () => {
    expect(await runJavascript("const list = []; while (true) list.push('x'.repeat(1_000_000))")).toMatchObject({ ok: false });
    expect(await runJavascript("function again() { return again() + 1 } return again()")).toMatchObject({ ok: false });
    // The next run starts fresh.
    expect(await runJavascript("return typeof list")).toMatchObject({ ok: true, value: "undefined" });
  });

  it("reports mistakes without running anything", async () => {
    expect(await checkSyntax("const a = 1;")).toBeNull();
    expect(await checkSyntax("const a = ;")).toMatch(/\S/);
  });
});
