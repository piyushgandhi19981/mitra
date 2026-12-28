import { bigserial, boolean, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type {
  ApprovalStatus, FileOrigin, FileStatus, MemoryStatus, RunError, RunMode, RunStatus, Source, StepStatus,
  TodoPriority, TodoStatus, ToolCallStatus, Understanding, UserSettings,
} from "@/shared/types";

/**
 * Drizzle table definitions. The matching SQL lives in `migrations.ts`; a test compares the two so
 * they cannot drift apart. Every user-owned table carries `user_id`, and every query filters on it.
 */

const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => value,
  fromDriver: (value) => Buffer.from(value),
});

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => at("created_at").notNull().defaultNow();
const updatedAt = () => at("updated_at").notNull().defaultNow();
const userId = () => text("user_id").notNull().references(() => users.id, { onDelete: "cascade" });

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").$type<"owner" | "member">().notNull(),
  settings: jsonb("settings").$type<Partial<UserSettings>>().notNull().default({}),
  createdAt: createdAt(),
  passwordChangedAt: at("password_changed_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  /** Keyed hash of the bearer token. The token itself is never stored. */
  id: text("id").primaryKey(),
  userId: userId(),
  kind: text("kind").$type<"web" | "mobile">().notNull(),
  userAgent: text("user_agent").notNull().default(""),
  ipHash: text("ip_hash").notNull().default(""),
  createdAt: createdAt(),
  lastSeenAt: at("last_seen_at").notNull().defaultNow(),
  expiresAt: at("expires_at").notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

export const oauthStates = pgTable("oauth_states", {
  stateHash: text("state_hash").primaryKey(),
  userId: userId(),
  verifier: text("verifier").notNull(),
  expiresAt: at("expires_at").notNull(),
});

export const credentials = pgTable("credentials", {
  id: text("id").primaryKey(),
  userId: userId(),
  /** Provider or service this secret belongs to, e.g. "gemini", "github", "tavily". */
  service: text("service").notNull(),
  secret: text("secret").notNull(),
  hint: text("hint").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("credentials_user_service_idx").on(t.userId, t.service)]);

export const providerState = pgTable("provider_state", {
  userId: userId(),
  provider: text("provider").notNull(),
  /** Model id, or "*" when the state applies to the whole provider. */
  model: text("model").notNull(),
  status: text("status").$type<"ok" | "cooldown" | "exhausted" | "blocked">().notNull(),
  reason: text("reason").notNull().default(""),
  until: at("until"),
  /** Remaining allowance exactly as reported by the provider, never estimated. */
  reported: jsonb("reported").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.provider, t.model] })]);

export const modelCalls = pgTable("model_calls", {
  id: text("id").primaryKey(),
  userId: userId(),
  runId: text("run_id"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  status: text("status").$type<"ok" | "error" | "aborted">().notNull(),
  errorCode: text("error_code"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  /** True when the provider did not report usage and the numbers are Mitra's own estimate. */
  estimated: boolean("estimated").notNull().default(false),
  /** What the same call would cost at public list prices, for information only. */
  listCostUsd: doublePrecision("list_cost_usd"),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("model_calls_user_idx").on(t.userId, t.createdAt), index("model_calls_run_idx").on(t.runId)]);

export const conversations = pgTable("conversations", {
  id: text("id").primaryKey(),
  userId: userId(),
  title: text("title").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)]);

export const messages = pgTable("messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userId: userId(),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  fileIds: jsonb("file_ids").$type<string[]>().notNull().default([]),
  sources: jsonb("sources").$type<Source[]>().notNull().default([]),
  runId: text("run_id"),
  /** Normalised words used for "search previous conversations". */
  terms: text("terms").array().notNull().default([]),
  createdAt: createdAt(),
}, (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt), index("messages_terms_idx").using("gin", t.terms)]);

export const runs = pgTable("runs", {
  id: text("id").primaryKey(),
  userId: userId(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull(),
  goal: text("goal").notNull(),
  mode: text("mode").$type<RunMode>().notNull(),
  status: text("status").$type<RunStatus>().notNull(),
  understanding: jsonb("understanding").$type<Understanding | null>(),
  toolGroups: jsonb("tool_groups").$type<string[]>().notNull().default([]),
  sources: jsonb("sources").$type<Source[]>().notNull().default([]),
  /** "auto" or "provider/model" as chosen by the user. */
  modelPreference: text("model_preference").notNull().default("auto"),
  provider: text("provider"),
  model: text("model"),
  /** Text of the answer while it is still being written, so a reconnecting client can catch up. */
  draft: text("draft").notNull().default(""),
  error: jsonb("error").$type<RunError | null>(),
  /** Set by the user while the run is executing; read by the engine between actions. */
  control: text("control").$type<"pause" | "cancel" | null>(),
  /** Whoever holds the lease is the only process allowed to advance this run. */
  leaseToken: text("lease_token"),
  leaseUntil: at("lease_until"),
  modelCallCount: integer("model_call_count").notNull().default(0),
  toolCallCount: integer("tool_call_count").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  listCostUsd: doublePrecision("list_cost_usd").notNull().default(0),
  nudges: integer("nudges").notNull().default(0),
  /** Working time only: waiting for approval or being paused does not count. */
  activeMs: integer("active_ms").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  finishedAt: at("finished_at"),
}, (t) => [index("runs_user_idx").on(t.userId, t.createdAt), index("runs_conversation_idx").on(t.conversationId, t.createdAt)]);

export const runSteps = pgTable("run_steps", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  status: text("status").$type<StepStatus>().notNull().default("pending"),
  findings: text("findings").notNull().default(""),
  startedAt: at("started_at"),
  finishedAt: at("finished_at"),
}, (t) => [index("run_steps_run_idx").on(t.runId, t.position)]);

/** The exact model transcript. Replaying it is what makes an interrupted run resumable. */
export const runMessages = pgTable("run_messages", {
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  message: jsonb("message").$type<unknown>().notNull(),
}, (t) => [primaryKey({ columns: [t.runId, t.position] })]);

export const runEvents = pgTable("run_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index("run_events_run_idx").on(t.runId, t.id)]);

export const toolCalls = pgTable("tool_calls", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  userId: userId(),
  stepId: text("step_id"),
  /** Id the model gave this call; needed to hand the result back. */
  callId: text("call_id").notNull(),
  name: text("name").notNull(),
  input: jsonb("input").$type<unknown>().notNull(),
  /** Hash of the exact input. An approval is only valid for this hash. */
  inputHash: text("input_hash").notNull(),
  status: text("status").$type<ToolCallStatus>().notNull(),
  output: text("output").notNull().default(""),
  summary: text("summary").notNull().default(""),
  /** Web addresses this call surfaced. `read_webpage` may open them without asking. */
  urls: jsonb("urls").$type<string[]>().notNull().default([]),
  attempts: integer("attempts").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: createdAt(),
  finishedAt: at("finished_at"),
}, (t) => [index("tool_calls_run_idx").on(t.runId, t.createdAt)]);

export const approvals = pgTable("approvals", {
  id: text("id").primaryKey(),
  userId: userId(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  toolCallId: text("tool_call_id").notNull().references(() => toolCalls.id, { onDelete: "cascade" }),
  tool: text("tool").notNull(),
  title: text("title").notNull(),
  reason: text("reason").notNull(),
  details: jsonb("details").$type<Array<{ label: string; value: string }>>().notNull().default([]),
  inputHash: text("input_hash").notNull(),
  status: text("status").$type<ApprovalStatus>().notNull().default("pending"),
  createdAt: createdAt(),
  expiresAt: at("expires_at").notNull(),
  decidedAt: at("decided_at"),
}, (t) => [index("approvals_user_idx").on(t.userId, t.status), index("approvals_run_idx").on(t.runId)]);

export const files = pgTable("files", {
  id: text("id").primaryKey(),
  userId: userId(),
  conversationId: text("conversation_id"),
  runId: text("run_id"),
  origin: text("origin").$type<FileOrigin>().notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull().default(""),
  status: text("status").$type<FileStatus>().notNull(),
  pages: integer("pages"),
  textChars: integer("text_chars").notNull().default(0),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
}, (t) => [index("files_user_idx").on(t.userId, t.createdAt)]);

export const fileParts = pgTable("file_parts", {
  fileId: text("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  data: bytea("data").notNull(),
}, (t) => [primaryKey({ columns: [t.fileId, t.position] })]);

export const fileChunks = pgTable("file_chunks", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  fileId: text("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  userId: userId(),
  position: integer("position").notNull(),
  /** Page, sheet or slide label, used in citations. */
  location: text("location").notNull().default(""),
  content: text("content").notNull(),
  terms: text("terms").array().notNull().default([]),
}, (t) => [index("file_chunks_file_idx").on(t.fileId, t.position), index("file_chunks_terms_idx").using("gin", t.terms)]);

export const memories = pgTable("memories", {
  id: text("id").primaryKey(),
  userId: userId(),
  content: text("content").notNull(),
  category: text("category").notNull().default("general"),
  status: text("status").$type<MemoryStatus>().notNull(),
  source: text("source").$type<"user" | "assistant">().notNull(),
  sensitive: boolean("sensitive").notNull().default(false),
  terms: text("terms").array().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("memories_user_idx").on(t.userId, t.status)]);

export const todos = pgTable("todos", {
  id: text("id").primaryKey(),
  userId: userId(),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  status: text("status").$type<TodoStatus>().notNull().default("open"),
  priority: text("priority").$type<TodoPriority>().notNull().default("normal"),
  dueAt: at("due_at"),
  remindAt: at("remind_at"),
  remindedAt: at("reminded_at"),
  completedAt: at("completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("todos_user_idx").on(t.userId, t.status, t.dueAt)]);

export const mcpServers = pgTable("mcp_servers", {
  id: text("id").primaryKey(),
  userId: userId(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  authHeader: text("auth_header"),
  enabled: boolean("enabled").notNull().default(true),
  /** Tools discovered on the server. `trusted` ones may run without asking each time. */
  tools: jsonb("tools").$type<Array<{ name: string; description: string; schema: unknown; trusted: boolean }>>().notNull().default([]),
  createdAt: createdAt(),
}, (t) => [index("mcp_servers_user_idx").on(t.userId)]);

export const auditLogs = pgTable("audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: text("user_id"),
  event: text("event").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  ipHash: text("ip_hash").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [index("audit_logs_user_idx").on(t.userId, t.createdAt)]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull(),
  windowStart: at("window_start").notNull(),
  count: integer("count").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.key, t.windowStart] })]);
