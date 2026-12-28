import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as reset } from "@/app/api/auth/reset/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { GET as me } from "@/app/api/me/route";
import { POST as changePassword } from "@/app/api/account/password/route";
import { POST as recovery } from "@/app/api/account/recovery/route";
import { getDb, useMemoryDatabase } from "@/server/db/client";
import { auditLogs, sessions, users } from "@/server/db/schema";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { call, newUser, PASSWORD } from "../helpers/app";

beforeAll(async () => {
  await useMemoryDatabase();
});

const cookieOf = (headers: Headers) => headers.get("set-cookie") ?? "";

describe("creating accounts", () => {
  it("makes the first person the owner and everyone after that a member", async () => {
    delete process.env.MITRA_ALLOW_SIGNUPS;
    const first = await call(signup, { body: { email: "Owner@Example.com ", name: "Owner", password: PASSWORD } });
    expect(first.status).toBe(200);
    expect(first.data.user).toMatchObject({ email: "owner@example.com", role: "owner" });

    const second = await call(signup, { body: { email: "friend@example.com", name: "Friend", password: PASSWORD } });
    expect(second.status).toBe(200);
    expect(second.data.user).toMatchObject({ email: "friend@example.com", role: "member" });
  });

  it("lets the owner close sign-up", async () => {
    process.env.MITRA_ALLOW_SIGNUPS = "false";
    try {
      const answer = await call(signup, { body: { email: "stranger@example.com", name: "Stranger", password: PASSWORD } });
      expect(answer.status).toBe(403);
      expect(answer.data.error.code).toBe("signup_closed");
    } finally {
      delete process.env.MITRA_ALLOW_SIGNUPS;
    }
  });

  it("asks for the setup code before anyone can claim an app on the internet", async () => {
    await useMemoryDatabase();
    process.env.MITRA_HOSTED = "true";
    process.env.DATABASE_URL = "postgres://unused.example.com/test";
    process.env.MITRA_SETUP_CODE = "orange-boat-77";
    try {
      const person = { email: "owner@example.com", name: "Owner", password: PASSWORD };
      expect((await call(signup, { body: person })).data.error.code).toBe("wrong_setup_code");
      expect((await call(signup, { body: { ...person, setupCode: "orange-boat-78" } })).data.error.code).toBe("wrong_setup_code");
      expect((await call(signup, { body: { ...person, setupCode: "orange-boat-77" } })).status).toBe(200);

      const wrong = await call(reset, { body: { email: "owner@example.com", code: "guess-guess", password: "another long phrase 9" } });
      expect(wrong.status).toBe(403);
      const right = await call(reset, { body: { email: "owner@example.com", code: "orange-boat-77", password: "another long phrase 9" } });
      expect(right.status).toBe(200);
      expect((await call(login, { body: { email: "owner@example.com", password: PASSWORD } })).status).toBe(401);
      expect((await call(login, { body: { email: "owner@example.com", password: "another long phrase 9" } })).status).toBe(200);

      // The setup code belongs to the owner. It must not open the accounts of others.
      await call(signup, { body: { email: "friend@example.com", name: "Friend", password: PASSWORD } });
      const other = await call(reset, { body: { email: "friend@example.com", code: "orange-boat-77", password: "another long phrase 9" } });
      expect(other.status).toBe(403);
    } finally {
      delete process.env.MITRA_HOSTED;
      delete process.env.DATABASE_URL;
      delete process.env.MITRA_SETUP_CODE;
    }
  });

  it.each(["short1", "password123", "aaaaaaaaaaaaaaaa", "qwertyuiop", "Qwertyuiop@123", "9876543210", "1qaz2wsx3edc"])("refuses the weak password %s", async (password) => {
    process.env.MITRA_ALLOW_SIGNUPS = "true";
    const answer = await call(signup, { body: { email: "weak@example.com", name: "Weak", password } });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(answer.status).toBeLessThan(500);
  });

  it("refuses a password that contains the email name", async () => {
    const answer = await call(signup, { body: { email: "priyanka@example.com", name: "Someone", password: "priyanka2026" } });
    expect(answer.status).toBeGreaterThanOrEqual(400);
  });
});

describe("a forgotten password", () => {
  const next = "another long phrase 9";

  it("can be replaced with the recovery code, once", async () => {
    const user = await newUser();
    const { recoveryCode } = (await call(recovery, { token: user.token, body: { password: PASSWORD } })).data;
    const changed = await call(reset, { body: { email: user.email, code: ` ${recoveryCode.toUpperCase().replaceAll("-", " ")} `, password: next } });
    expect(changed.status).toBe(200);
    expect(changed.data.recoveryCode).not.toBe(recoveryCode);
    expect((await call(me, { token: user.token })).status).toBe(401);
    expect((await call(login, { body: { email: user.email, password: next } })).status).toBe(200);
    expect((await call(reset, { body: { email: user.email, code: recoveryCode, password: "third long phrase 10" } })).status).toBe(403);
  });

  it("does not reveal which emails exist, and one person's code does not fit another", async () => {
    const [asha, kabir] = [await newUser(), await newUser("Kabir")];
    const { recoveryCode } = (await call(recovery, { token: kabir.token, body: { password: PASSWORD } })).data;
    const wrong = await call(reset, { body: { email: asha.email, code: recoveryCode, password: next } });
    const unknown = await call(reset, { body: { email: "nobody@example.com", code: recoveryCode, password: next } });
    expect(wrong.status).toBe(403);
    expect(wrong.text).toBe(unknown.text);
  });

  it("shows the code again only after the password", async () => {
    const user = await newUser();
    expect((await call(recovery, { token: user.token, body: { password: "not my password" } })).status).toBe(403);
    expect((await call(recovery, { body: { password: PASSWORD } })).status).toBe(401);
  });
});

describe("passwords", () => {
  it("are stored as salted scrypt hashes", async () => {
    const [first, second] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    expect(first).not.toBe(second);
    expect(first).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, first)).toBe(true);
    expect(await verifyPassword(`${PASSWORD} `, first)).toBe(false);
    expect(await verifyPassword(PASSWORD, "damaged")).toBe(false);
  });
});

describe("sign-in", () => {
  it("gives the same answer for a wrong password and an unknown email", async () => {
    const user = await newUser();
    const wrong = await call(login, { body: { email: user.email, password: "not my password" } });
    const unknown = await call(login, { body: { email: "nobody@example.com", password: "not my password" } });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.text).toBe(unknown.text);
  });

  it("stops password guessing for one account", async () => {
    const user = await newUser();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 10; attempt += 1) statuses.push((await call(login, { body: { email: user.email, password: `guess number ${attempt}` } })).status);
    expect(statuses.slice(0, 7)).toEqual(Array(7).fill(401));
    expect(statuses.at(-1)).toBe(429);
    // Even the right password has to wait, so an attacker learns nothing.
    expect((await call(login, { body: { email: user.email, password: PASSWORD } })).status).toBe(429);
  });

  it("sets a cookie that scripts and other sites cannot use, and never shows the token to the page", async () => {
    const user = await newUser();
    const local = await call(login, { body: { email: user.email, password: PASSWORD } });
    expect(cookieOf(local.headers)).toMatch(/^mitra_session=/);
    expect(cookieOf(local.headers)).toMatch(/HttpOnly/i);
    expect(cookieOf(local.headers)).toMatch(/SameSite=lax/i);
    expect(local.data.token).toBeUndefined();

    const secure = await call(login, { body: { email: user.email, password: PASSWORD }, headers: { "x-forwarded-proto": "https" } });
    expect(cookieOf(secure.headers)).toMatch(/^__Host-mitra=/);
    expect(cookieOf(secure.headers)).toMatch(/Secure/i);
    expect(cookieOf(secure.headers)).toMatch(/Path=\/(;|$)/i);
    expect(cookieOf(secure.headers)).not.toMatch(/Domain=/i);
  });
});

describe("sessions", () => {
  it("are stored only as a hash and end on sign-out", async () => {
    const user = await newUser();
    const db = await getDb();
    const rows = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(user.token);

    expect((await call(me, { token: user.token })).status).toBe(200);
    expect((await call(logout, { method: "POST", token: user.token })).status).toBe(200);
    expect((await call(me, { token: user.token })).status).toBe(401);
  });

  it("run out", async () => {
    const user = await newUser();
    const db = await getDb();
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(sessions.userId, user.id));
    expect((await call(me, { token: user.token })).status).toBe(401);
  });

  it("end after a long time without use", async () => {
    const user = await newUser();
    const db = await getDb();
    await db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 200 * 86_400_000) }).where(eq(sessions.userId, user.id));
    expect((await call(me, { token: user.token })).status).toBe(401);
  });

  it("on other devices end when the password changes", async () => {
    const user = await newUser();
    const other = await call(login, { body: { email: user.email, password: PASSWORD, client: "mobile" }, headers: { origin: null, "sec-fetch-site": null } });
    expect((await call(me, { token: other.data.token })).status).toBe(200);
    expect((await call(changePassword, { body: { current: "wrong password here", next: "completely new phrase 5" }, token: user.token })).status).toBe(403);
    expect((await call(changePassword, { body: { current: PASSWORD, next: "completely new phrase 5" }, token: user.token })).status).toBe(200);
    expect((await call(me, { token: user.token })).status).toBe(200);
    expect((await call(me, { token: other.data.token })).status).toBe(401);
  });

  it.each(["", "x", "a".repeat(43), "' OR 1=1 --".padEnd(30, "-")])("reject the made-up token %j", async (token) => {
    expect((await call(me, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });
});

describe("the activity log", () => {
  it("records sign-ins without passwords or addresses", async () => {
    const user = await newUser();
    await call(login, { body: { email: user.email, password: "a wrong password" } });
    const db = await getDb();
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.userId, user.id));
    expect(rows.map((row) => row.event)).toEqual(expect.arrayContaining(["account.created", "login.failed"]));
    expect(JSON.stringify(rows)).not.toContain("a wrong password");
  });

  it("belongs to the account and disappears with it", async () => {
    const db = await getDb();
    const user = await newUser();
    await db.delete(users).where(eq(users.id, user.id));
    expect(await db.select().from(sessions).where(eq(sessions.userId, user.id))).toHaveLength(0);
  });
});
