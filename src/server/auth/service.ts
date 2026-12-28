import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Registration } from "@/shared/types";
import { getDb } from "../db/client";
import { auditLogs, users } from "../db/schema";
import { isShared, setupCode, signupsAllowed } from "../env";
import { AppError } from "../errors";
import { newId } from "../ids";
import { audit, type RequestMeta } from "../security/audit";
import { safeEqual } from "../security/crypto";
import { rateLimit } from "../security/rate-limit";
import { isRecoveryCode, recoveryCode } from "./recovery";
import { assertStrongPassword, hashPassword, verifyAgainstDecoy, verifyPassword } from "./password";
import { createSession, endAllSessions, type AuthContext, type UserRow } from "./sessions";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address."));
const password = z.string().min(1, "Enter your password.").max(200);
const client = z.enum(["web", "mobile"]).default("web");

export const registerSchema = z.object({
  email,
  password,
  name: z.string().trim().min(1, "Enter your name.").max(80),
  setupCode: z.string().max(200).optional(),
  timezone: z.string().max(64).optional(),
  client,
});
export const loginSchema = z.object({ email, password, client });
export const resetSchema = z.object({ email, code: z.string().min(1).max(200), password });
export const changePasswordSchema = z.object({ current: password, next: password });

export async function registrationState(): Promise<Registration> {
  const db = await getDb();
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(users);
  if (!row?.count) return "first_run";
  return signupsAllowed() ? "open" : "closed";
}

function checkSetupCode(given: string | undefined): void {
  const expected = setupCode();
  if (!expected) throw new AppError("setup_required", "MITRA_SETUP_CODE is not configured.", 503);
  if (!given || !safeEqual(given.trim(), expected)) {
    throw new AppError("wrong_setup_code", "That setup code is not correct. It is the MITRA_SETUP_CODE value you saved when deploying.", 403);
  }
}

export async function register(input: z.infer<typeof registerSchema>, meta: RequestMeta) {
  const state = await registrationState();
  await rateLimit(state === "open" ? "signupPerIp" : "setupPerIp", meta.ipHash);
  if (state === "closed") throw new AppError("signup_closed", "The owner of this Mitra has turned off new accounts.", 403);
  // Where others can open the page, only the person who set the app up may claim the owner account.
  if (state === "first_run" && isShared()) checkSetupCode(input.setupCode);
  assertStrongPassword(input.password, input.email, input.name);

  const db = await getDb();
  const [user] = await db
    .insert(users)
    .values({
      id: newId("usr"),
      email: input.email,
      name: input.name,
      role: state === "first_run" ? "owner" : "member",
      passwordHash: await hashPassword(input.password),
      settings: input.timezone ? { timezone: input.timezone } : {},
    })
    .onConflictDoNothing()
    .returning();
  if (!user) throw new AppError("account_exists", "An account already exists. Please sign in instead.", 409);
  await audit("account.created", user.id, { role: user.role }, meta);
  return { user, session: await createSession(user.id, input.client, meta) };
}

export async function login(input: z.infer<typeof loginSchema>, meta: RequestMeta) {
  await rateLimit("loginPerIp", meta.ipHash);
  await rateLimit("loginPerAccount", input.email);
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const valid = user ? await verifyPassword(input.password, user.passwordHash) : await verifyAgainstDecoy(input.password);
  if (!user || !valid) {
    await audit("login.failed", user?.id ?? null, {}, meta);
    // Same message for both cases, so nobody can probe which emails exist.
    throw new AppError("invalid_login", "Email or password is not correct.", 401);
  }
  await audit("login.success", user.id, { client: input.client }, meta);
  return { user, session: await createSession(user.id, input.client, meta) };
}

/** No email service is needed: everyone has a recovery code, and for the owner the setup code works too. */
export async function resetPassword(input: z.infer<typeof resetSchema>, meta: RequestMeta): Promise<{ recoveryCode: string }> {
  await rateLimit("setupPerIp", meta.ipHash);
  await rateLimit("loginPerAccount", input.email);
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const ownerCode = user?.role === "owner" ? setupCode() : null;
  if (!user || !(isRecoveryCode(user, input.code) || (ownerCode && safeEqual(input.code.trim(), ownerCode)))) {
    // Same message for both cases, so nobody can probe which emails exist.
    throw new AppError("wrong_recovery_code", "The email address or the code is not correct.", 403);
  }
  const next = await setPassword(user, input.password);
  await endAllSessions(user.id);
  await audit("password.reset", user.id, {}, meta);
  return next;
}

export async function changePassword(auth: AuthContext, input: z.infer<typeof changePasswordSchema>, meta: RequestMeta): Promise<{ recoveryCode: string }> {
  await confirmPassword(auth.user, input.current);
  const next = await setPassword(auth.user, input.next);
  await endAllSessions(auth.user.id, auth.sessionId);
  await audit("password.changed", auth.user.id, {}, meta);
  return next;
}

/** Re-checks the password before anything irreversible. */
export async function confirmPassword(user: UserRow, given: string): Promise<void> {
  await rateLimit("loginPerAccount", user.email);
  if (!(await verifyPassword(given, user.passwordHash))) throw new AppError("invalid_login", "Your current password is not correct.", 403);
}

/** A new password also means a new recovery code. */
async function setPassword(user: UserRow, next: string): Promise<{ recoveryCode: string }> {
  assertStrongPassword(next, user.email, user.name);
  const db = await getDb();
  const passwordHash = await hashPassword(next);
  await db.update(users).set({ passwordHash, passwordChangedAt: new Date() }).where(eq(users.id, user.id));
  return { recoveryCode: recoveryCode({ id: user.id, passwordHash }) };
}

/** Deletes the account and, through foreign keys, everything that belongs to it. */
export async function deleteAccount(auth: AuthContext, given: string): Promise<void> {
  await confirmPassword(auth.user, given);
  const db = await getDb();
  await db.delete(auditLogs).where(eq(auditLogs.userId, auth.user.id));
  await db.delete(users).where(eq(users.id, auth.user.id));
}
