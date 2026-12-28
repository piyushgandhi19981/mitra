import "server-only";
import { desc, eq } from "drizzle-orm";
import type { AuditView } from "@/shared/types";
import { getDb } from "../db/client";
import { auditLogs } from "../db/schema";
import { log } from "../log";
import { redactObject } from "./redact";

export type AuditEvent =
  | "account.created" | "account.deleted" | "account.exported"
  | "login.success" | "login.failed" | "logout" | "session.revoked"
  | "password.changed" | "password.reset"
  | "key.saved" | "key.removed" | "key.toggled"
  | "approval.approved" | "approval.denied"
  | "file.rejected" | "file.deleted" | "memory.deleted" | "memory.saved"
  | "mcp.added" | "mcp.removed" | "mcp.trust_changed"
  | "github.connected" | "github.disconnected"
  | "guard.blocked" | "settings.changed";

export interface RequestMeta {
  ipHash: string;
  userAgent: string;
}

/** Security-relevant history. Failing to write it is logged but never breaks the user's action. */
export async function audit(event: AuditEvent, userId: string | null, detail: Record<string, unknown> = {}, meta?: RequestMeta): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(auditLogs).values({
      event,
      userId,
      detail: redactObject(detail) as Record<string, unknown>,
      ipHash: meta?.ipHash ?? "",
      userAgent: meta?.userAgent.slice(0, 300) ?? "",
    });
  } catch (error) {
    log.error("Could not write audit entry", error, { event });
  }
}

export async function listAudit(userId: string, limit = 100): Promise<AuditView[]> {
  const db = await getDb();
  const rows = await db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.id)).limit(limit);
  return rows.map((row) => ({ id: row.id, event: row.event, detail: row.detail, at: row.createdAt.toISOString() }));
}
