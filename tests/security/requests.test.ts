import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as listTodos, POST as addTodo } from "@/app/api/todos/route";
import { PATCH as updateMe } from "@/app/api/me/route";
import { POST as chat } from "@/app/api/chat/route";
import { POST as memory } from "@/app/api/memories/route";
import { GET as search } from "@/app/api/search/route";
import { GET as calendar } from "@/app/api/todos/calendar/route";
import * as todoService from "@/server/todos/service";
import { useMemoryDatabase } from "@/server/db/client";
import { rateLimit } from "@/server/security/rate-limit";
import { call, newUser, PASSWORD, type TestUser } from "../helpers/app";

let user: TestUser;
let cookie: string;

beforeAll(async () => {
  await useMemoryDatabase();
  user = await newUser();
  const answer = await call(login, { body: { email: user.email, password: PASSWORD } });
  cookie = answer.headers.get("set-cookie")!.split(";")[0]!;
});

describe("requests from other websites (CSRF)", () => {
  const body = { title: "Buy milk" };

  it("accepts the app itself", async () => {
    expect((await call(addTodo, { cookie, body })).status).toBe(200);
  });

  it.each([
    ["another site", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }],
    ["another site without fetch metadata", { origin: "https://evil.example", "sec-fetch-site": null }],
    ["a neighbouring subdomain", { origin: "http://sub.localhost:3000", "sec-fetch-site": "same-site" }],
    ["a sandboxed page", { origin: "null", "sec-fetch-site": "cross-site" }],
    ["no origin at all", { origin: null, "sec-fetch-site": null }],
    ["another port", { origin: "http://localhost:4000", "sec-fetch-site": null }],
  ])("blocks %s", async (_name, headers) => {
    const answer = await call(addTodo, { cookie, body, headers });
    expect(answer.status).toBe(403);
  });

  it("does not trust forwarding headers on a computer that is not behind Vercel", async () => {
    const answer = await call(addTodo, { cookie, body, headers: { origin: "https://evil.example", "sec-fetch-site": null, "x-forwarded-host": "evil.example" } });
    expect(answer.status).toBe(403);
  });

  it("protects the sign-in form as well", async () => {
    const answer = await call(login, { body: { email: user.email, password: PASSWORD }, headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } });
    expect(answer.status).toBe(403);
    // Pretending to be the mobile app does not help a website, because browsers always send these headers.
    const fake = await call(login, { body: { email: user.email, password: PASSWORD, client: "mobile" }, headers: { origin: "https://evil.example" } });
    expect(fake.status).toBe(403);
  });
});

describe("input", () => {
  it("must be JSON of a sensible size", async () => {
    expect((await call(addTodo, { token: user.token, body: "title=x", headers: { "content-type": "application/x-www-form-urlencoded" } })).status).toBe(415);
    expect((await call(addTodo, { token: user.token, body: "{not json" })).status).toBe(400);
    expect((await call(addTodo, { token: user.token, body: { title: "x".repeat(2_000_000) } })).status).toBe(413);
  });

  it("is validated field by field", async () => {
    const answer = await call(chat, { token: user.token, body: { message: "   " } });
    expect(answer.status).toBe(422);
    expect(answer.data.error.details.field).toBe("message");
    expect((await call(updateMe, { method: "PATCH", token: user.token, body: { settings: { role: "owner" } } })).status).toBe(422);
    expect((await call(memory, { token: user.token, body: { content: "ok" } })).status).toBe(422);
  });

  it("cannot change the database query", async () => {
    const title = "'); DROP TABLE users; --";
    expect((await call(addTodo, { token: user.token, body: { title } })).status).toBe(200);
    const list = await call(listTodos, { token: user.token });
    expect(list.data.todos.some((todo: { title: string }) => todo.title === title)).toBe(true);
    const found = await call(search, { token: user.token, query: `?q=${encodeURIComponent("' OR '1'='1")}` });
    expect(found.status).toBe(200);
  });

  it("cannot add lines to the exported calendar", async () => {
    await call(addTodo, { token: user.token, body: { title: "Lunch\r\nATTENDEE:mailto:evil@example.com", dueAt: "2027-01-05T10:00:00.000Z" } });
    const file = await call(calendar, { token: user.token });
    expect(file.status).toBe(200);
    expect(file.text).not.toMatch(/^ATTENDEE/m);
  });
});

describe("answers", () => {
  it("never contain internal details of an unexpected error", async () => {
    const spy = vi.spyOn(todoService, "listTodos").mockRejectedValueOnce(new Error("connect ECONNREFUSED postgres://admin:hunter2@db.internal/main"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = await call(listTodos, { token: user.token });
    expect(answer.status).toBe(500);
    expect(answer.text).not.toMatch(/ECONNREFUSED|hunter2|postgres/);
    expect(JSON.stringify(quiet.mock.calls)).not.toContain("hunter2");
    spy.mockRestore();
    quiet.mockRestore();
  });

  it("are never cached", async () => {
    expect((await call(listTodos, { token: user.token })).headers.get("cache-control")).toBe("no-store");
  });

  it("need a sign-in", async () => {
    expect((await call(listTodos)).status).toBe(401);
  });
});

describe("rate limits", () => {
  it("count per person", async () => {
    for (let index = 0; index < 6; index += 1) await rateLimit("export", "someone");
    await expect(rateLimit("export", "someone")).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    await expect(rateLimit("export", "someone else")).resolves.toBeUndefined();
  });
});
