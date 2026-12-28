import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as activity } from "@/app/api/account/activity/route";
import { POST as exportData } from "@/app/api/account/export/route";
import { GET as providers, POST as connect } from "@/app/api/providers/route";
import { getDb, useMemoryDatabase } from "@/server/db/client";
import { auditLogs, credentials } from "@/server/db/schema";
import { decryptSecret, encryptSecret, safeEqual } from "@/server/security/crypto";
import { containsSecret, redactObject, redactSecrets } from "@/server/security/redact";
import { readCredential } from "@/server/security/vault";
import { call, newUser, PASSWORD, type TestUser } from "../helpers/app";

// Invented keys are written in two parts, so that GitHub does not mistake them for real ones.
const KEY = "AIza" + "SyD3m0-Only_For_Tests_abcdefghijklmn";

describe("encryption", () => {
  it("hides the value, differs every time and detects changes", () => {
    const first = encryptSecret(KEY, "user:gemini");
    expect(first).not.toContain(KEY);
    expect(encryptSecret(KEY, "user:gemini")).not.toBe(first);
    expect(decryptSecret(first, "user:gemini")).toBe(KEY);
    const damaged = `${first.slice(0, -2)}${first.endsWith("AA") ? "BB" : "AA"}`;
    expect(() => decryptSecret(damaged, "user:gemini")).toThrow();
  });

  it("binds a key to its owner and provider, so a copied row is useless", () => {
    expect(() => decryptSecret(encryptSecret(KEY, "asha:gemini"), "ravi:gemini")).toThrow();
    expect(() => decryptSecret(encryptSecret(KEY, "asha:gemini"), "asha:groq")).toThrow();
  });

  it("compares secrets without leaking their length or content through time", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("an API key", () => {
  let user: TestUser;
  beforeAll(async () => {
    await useMemoryDatabase();
    user = await newUser();
  });
  afterEach(() => vi.restoreAllMocks());

  it("is tested with a free request, stored encrypted and never shown again", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"models":[]}', { status: 200 }));
    const saved = await call(connect, { token: user.token, body: { provider: "gemini", apiKey: KEY, confirmed: true } });
    expect(saved.status).toBe(200);
    // The only other request looks for local models on this computer.
    const outside = network.mock.calls.map(([url]) => String(url)).filter((url) => !url.startsWith("http://127.0.0.1"));
    expect(outside).toEqual(["https://generativelanguage.googleapis.com/v1beta/models?pageSize=1"]);
    expect(saved.text).not.toContain(KEY);

    const db = await getDb();
    const [row] = await db.select().from(credentials).where(eq(credentials.userId, user.id));
    expect(JSON.stringify(row)).not.toContain(KEY);
    expect((await readCredential(user.id, "gemini"))!.open()).toBe(KEY);

    const everything = [await call(providers, { token: user.token }), await call(activity, { token: user.token }), await call(exportData, { token: user.token, body: { password: PASSWORD } })];
    for (const answer of everything) {
      expect(answer.status).toBe(200);
      expect(answer.text).not.toContain(KEY);
      expect(answer.text).not.toContain(KEY.slice(4, 20));
    }
    expect(JSON.stringify(await db.select().from(auditLogs))).not.toContain(KEY);
  });

  it("is not saved when the provider refuses it or a condition is not confirmed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 401 }));
    expect((await call(connect, { token: user.token, body: { provider: "groq", apiKey: "gsk_testtesttesttesttest", confirmed: true } })).status).toBe(422);
    expect((await call(connect, { token: user.token, body: { provider: "groq", apiKey: "gsk_testtesttesttesttest" } })).status).toBe(422);
    expect(await readCredential(user.id, "groq")).toBeNull();
  });
});

describe("text that is logged or handed to a model", () => {
  it.each([
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz", "sk-proj-abcdefghijklmnopqrstuvwxyz", "AIza" + "SyD3m0OnlyForTestsabcdefghijklmnop", "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789",
    "github_pat_" + "11ABCDEFG0abcdefghijkl_mnop", "xoxb-" + "123456789012-abcdefghij", "AKIA" + "IOSFODNN7EXAMPLE", "gsk_abcdefghijklmnopqrstuvwx",
    "postgresql://owner:s3cretpass@db.example.com/main", "Bearer abcdefghijklmnopqrstuvwxyz", "https://example.com/?api_key=abcdef123456",
    "-----BEGIN RSA " + "PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----",
  ])("loses %s", (secret) => {
    expect(containsSecret(`Look: ${secret}`)).toBe(true);
    const clean = redactSecrets(`Look: ${secret} end`);
    expect(clean).toContain("removed");
    expect(clean).not.toMatch(/abcdefghij|s3cretpass|IOSFODNN7|MIIabc|abcdef123456|OnlyForTests/);
  });

  it("keeps ordinary text as it is", () => {
    const text = "The risk-based approach costs ₹60,000. See https://example.com/?page=2 and sk-8 shoes.";
    expect(redactSecrets(text)).toBe(text);
  });

  it("loses fields with telling names", () => {
    expect(redactObject({ password: "x", nested: { apiKey: "y", note: "fine" } })).toEqual({ password: "[removed]", nested: { apiKey: "[removed]", note: "fine" } });
  });
});
