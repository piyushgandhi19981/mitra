import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as usage } from "@/app/api/usage/route";
import { GET as providers } from "@/app/api/providers/route";
import { useMemoryDatabase } from "@/server/db/client";
import { nextReset } from "@/server/gateway/clock";
import { PROVIDERS } from "@/server/gateway/catalog";
import { updateConnection } from "@/server/gateway/providers";
import { applyFailure, clearRestrictions, quotaSnapshot, recordCall } from "@/server/gateway/quota";
import { generate, type ModelNeeds, NoModelError, selectModels } from "@/server/gateway/router";
import { saveCredential } from "@/server/security/vault";
import { ALLOWANCE_EXHAUSTED, DEFAULT_SETTINGS } from "@/shared/types";
import { call, newUser, type TestUser } from "../helpers/app";

const needs: ModelNeeds = { preference: "auto", tier: "strong", vision: false, minInput: 3_000, current: null };
const gemini = PROVIDERS.find((provider) => provider.id === "gemini")!;
const meta = { ipHash: "", userAgent: "" };
let user: TestUser;

beforeAll(async () => {
  process.env.OLLAMA_URL = "http://127.0.0.1:1"; // Nothing listens there.
  await useMemoryDatabase();
  user = await newUser();
});
afterEach(() => vi.restoreAllMocks());

const select = (settings = DEFAULT_SETTINGS) => selectModels(user.id, settings, needs);
const ask = () => generate({
  userId: user.id, runId: null, settings: DEFAULT_SETTINGS, needs, signal: new AbortController().signal,
  build: () => ({ system: "", messages: [{ role: "user", content: "Hi" }], tools: {}, toolChoice: "auto" }) as never,
  onText: () => undefined, onRestart: () => undefined, onEvent: async () => undefined,
});

describe("without a connected model", () => {
  it("nothing is called and the user is told what to do", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    await expect(ask()).rejects.toMatchObject({ code: "no_model" });
    expect(network.mock.calls.every(([url]) => String(url).startsWith("http://127.0.0.1"))).toBe(true);
  });
});

describe("a used-up allowance", () => {
  beforeAll(async () => {
    await saveCredential(user.id, "gemini", { secret: "AIza" + "SyTESTTESTTESTTESTTESTTESTTESTTEST1", meta: {} });
  });

  it("switches a model off until its reset, and then on again", async () => {
    const model = gemini.models[0]!;
    await applyFailure(user.id, "gemini", model.id, { kind: "quota_exhausted", message: "Used up", scope: "model" });
    const now = await select();
    expect(now.ready.map((entry) => entry.model.id)).not.toContain(model.id);
    expect(now.unavailable).toEqual([expect.objectContaining({ ref: `gemini/${model.id}`, status: "exhausted", until: nextReset(gemini.resetZone) })]);

    vi.useFakeTimers({ now: nextReset(gemini.resetZone).getTime() + 1_000, toFake: ["Date"] });
    expect((await select()).ready.map((entry) => entry.model.id)).toContain(model.id);
    vi.useRealTimers();
    await clearRestrictions(user.id, "gemini");
  });

  it("of every model shows the agreed message and calls nobody", async () => {
    await applyFailure(user.id, "gemini", "any", { kind: "quota_exhausted", message: "Used up", scope: "provider" });
    const network = vi.spyOn(globalThis, "fetch");
    const problem = await ask().catch((error: unknown) => error);
    expect(problem).toBeInstanceOf(NoModelError);
    expect(problem).toMatchObject({ code: "allowance_exhausted", message: ALLOWANCE_EXHAUSTED });
    expect(ALLOWANCE_EXHAUSTED).toBe("Free AI allowance exhausted. Please select another available model or try again after the reset.");
    expect(network.mock.calls.filter(([url]) => !String(url).startsWith("http://127.0.0.1"))).toEqual([]);
    await clearRestrictions(user.id, "gemini");
  });

  it("does not come back by itself when a provider asked for payment", async () => {
    await applyFailure(user.id, "gemini", "any", { kind: "billing_required", message: "Payment", scope: "provider" });
    vi.useFakeTimers({ now: Date.now() + 90 * 86_400_000, toFake: ["Date"] });
    expect((await select()).ready).toEqual([]);
    vi.useRealTimers();
    // Only the user can switch it on again.
    await updateConnection(user.id, "gemini", { enabled: true }, meta);
    expect((await select()).ready.length).toBeGreaterThan(0);
  });
});

describe("a model that is only busy", () => {
  it("is not reported as a used-up allowance", async () => {
    await applyFailure(user.id, "gemini", "any", { kind: "overloaded", message: "The model is busy right now.", scope: "provider" });
    await expect(ask()).rejects.toMatchObject({ code: "model_failed", message: "The model is busy right now.", until: expect.any(Date) });
    await clearRestrictions(user.id, "gemini");
  });
});

describe("switching models", () => {
  it("does not happen when the user turned it off", async () => {
    const chosen = `gemini/${gemini.models[1]!.id}`;
    const only = await selectModels(user.id, { ...DEFAULT_SETTINGS, autoSwitchModels: false }, { ...needs, preference: chosen });
    expect(only.ready.map((entry) => entry.ref)).toEqual([chosen]);
    const free = await selectModels(user.id, DEFAULT_SETTINGS, { ...needs, preference: chosen });
    expect(free.ready[0]!.ref).toBe(chosen);
    expect(free.ready.length).toBeGreaterThan(1);
  });

  it("never picks a provider the user switched off", async () => {
    await updateConnection(user.id, "gemini", { enabled: false }, meta);
    expect((await select()).ready).toEqual([]);
    await updateConnection(user.id, "gemini", { enabled: true }, meta);
  });
});

describe("included Claude credit", () => {
  it("stops at the monthly limit the user chose", async () => {
    await saveCredential(user.id, "anthropic", { secret: "sk-ant-api03-testtesttesttesttest", meta: { budgetUsd: 1 } });
    const ready = async () => (await select()).ready.filter((entry) => entry.connection.provider.id === "anthropic").length;
    expect(await ready()).toBeGreaterThan(0);
    const model = PROVIDERS.find((provider) => provider.id === "anthropic")!.models[0]!.id;
    await recordCall({ userId: user.id, runId: null, provider: "anthropic", model, status: "ok", inputTokens: 1_000, outputTokens: 1_000, estimated: false, listCostUsd: 1.01, durationMs: 5 });
    expect(await ready()).toBe(0);
  });
});

describe("numbers shown to the user", () => {
  it("count real calls and say “unknown” when a provider does not report what is left", async () => {
    const model = gemini.models[0]!.id;
    await recordCall({ userId: user.id, runId: null, provider: "gemini", model, status: "ok", inputTokens: 120, outputTokens: 30, estimated: false, listCostUsd: null, durationMs: 5 });
    expect((await quotaSnapshot(user.id)).usedToday("gemini", model)).toEqual({ requests: 1, inputTokens: 120, outputTokens: 30 });
    const shown = await call(providers, { token: user.token });
    const view = shown.data.providers.find((entry: { id: string }) => entry.id === "gemini");
    expect(JSON.stringify(view)).toMatch(/unknown|null/);
    const page = await call(usage, { token: user.token });
    expect(page.status).toBe(200);
    expect(page.text).toContain(model);
  });
});
