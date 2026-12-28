/**
 * Types shared by the server, the web app and the mobile app.
 * Dates are ISO strings here because that is how they travel over the API.
 */

export type Locale = "en" | "hi" | "hinglish";
export type Theme = "system" | "light" | "dark";

export interface UserSettings {
  /** Language of the interface. */
  locale: Locale;
  /** Language Mitra answers in. "auto" mirrors whatever the user writes. */
  replyLanguage: "auto" | Locale;
  theme: Theme;
  timezone: string;
  memoryEnabled: boolean;
  /** May Mitra suggest things to remember? Suggestions are never saved without a click. */
  memorySuggestions: boolean;
  /** When a free allowance runs out, continue on another free model the user has enabled. */
  autoSwitchModels: boolean;
  /** "auto" or "provider/model". */
  defaultModel: string;
  customInstructions: string;
}

export const DEFAULT_SETTINGS: UserSettings = {
  locale: "en",
  replyLanguage: "auto",
  theme: "system",
  timezone: "UTC",
  memoryEnabled: true,
  memorySuggestions: true,
  autoSwitchModels: true,
  defaultModel: "auto",
  customInstructions: "",
};

export interface UserView {
  id: string;
  email: string;
  name: string;
  role: "owner" | "member";
  settings: UserSettings;
}

/* ---------------------------------------------------------------- runs */

export type RunMode = "auto" | "chat" | "task";
export type RunStatus =
  | "queued" | "running" | "waiting_approval" | "waiting_quota" | "paused"
  | "completed" | "failed" | "cancelled";

export const ACTIVE_RUN_STATUSES: RunStatus[] = ["queued", "running"];
export const FINISHED_RUN_STATUSES: RunStatus[] = ["completed", "failed", "cancelled"];

export type StepStatus = "pending" | "active" | "done" | "failed" | "skipped";
export type ToolCallStatus = "pending" | "awaiting_approval" | "running" | "done" | "error" | "denied" | "interrupted";
export type ApprovalStatus = "pending" | "approved" | "denied" | "expired" | "used";

export interface Understanding {
  objective: string;
  assumptions: string[];
  deliverables: string[];
}

export interface Source {
  id: number;
  title: string;
  kind: "web" | "file" | "github";
  url?: string;
  fileId?: string;
  location?: string;
  retrievedAt: string;
}

export interface RunError {
  code: string;
  message: string;
  retryable: boolean;
  /** When a free allowance resets, if known. */
  retryAt?: string;
}

export interface StepView {
  id: string;
  title: string;
  detail: string;
  status: StepStatus;
  findings: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ToolCallView {
  id: string;
  stepId: string | null;
  name: string;
  title: string;
  status: ToolCallStatus;
  /** Short human summary, e.g. "8 results for ..." */
  summary: string;
  input: unknown;
  output: string;
  attempts: number;
  durationMs: number;
  createdAt: string;
}

export interface ApprovalView {
  id: string;
  runId: string;
  toolCallId: string;
  tool: string;
  title: string;
  reason: string;
  details: Array<{ label: string; value: string }>;
  status: ApprovalStatus;
  expiresAt: string;
}

export type RunEventType =
  | "understood" | "planned" | "step_started" | "step_finished"
  | "model_call" | "model_error" | "model_switched"
  | "tool_started" | "tool_finished" | "tool_failed" | "tool_retried"
  | "approval_requested" | "approval_decided" | "file_created"
  | "paused" | "resumed" | "checkpoint" | "nudged" | "quota_exhausted"
  | "completed" | "failed" | "cancelled";

export interface RunEventView {
  id: number;
  type: RunEventType;
  data: Record<string, unknown>;
  at: string;
}

export interface RunSummary {
  id: string;
  conversationId: string;
  userMessageId: string;
  goal: string;
  mode: RunMode;
  status: RunStatus;
  understanding: Understanding | null;
  modelPreference: string;
  provider: string | null;
  model: string | null;
  error: RunError | null;
  modelCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  /** Always 0: Mitra only uses free allowances. Kept explicit so the UI can show it. */
  actualCostUsd: 0;
  /** What the same work would have cost at public list prices. Null when no list price exists. */
  listCostUsd: number | null;
  activeMs: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface RunView extends RunSummary {
  draft: string;
  steps: StepView[];
  tools: ToolCallView[];
  approvals: ApprovalView[];
  files: FileView[];
  sources: Source[];
  events: RunEventView[];
}

/** One line of the live stream returned by `POST /api/runs/:id/stream`. */
export type StreamEvent =
  | { type: "snapshot"; run: RunView }
  | { type: "run"; run: Partial<RunSummary> }
  | { type: "steps"; steps: StepView[] }
  | { type: "tool"; tool: ToolCallView }
  | { type: "approval"; approval: ApprovalView }
  | { type: "file"; file: FileView }
  | { type: "sources"; sources: Source[] }
  | { type: "event"; event: RunEventView }
  /** Append to the draft answer. */
  | { type: "delta"; text: string }
  /** Replace the draft answer. */
  | { type: "draft"; text: string }
  | { type: "message"; message: MessageView }
  /** `reconnect` asks the client to call the stream again: the run paused at a checkpoint. */
  | { type: "end"; status: RunStatus; reconnect: boolean };

/* ------------------------------------------------- conversations & files */

export interface ConversationView {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: string;
  /** Status of the latest run, so the sidebar can show unfinished work. */
  runStatus: RunStatus | null;
}

export interface MessageView {
  id: string;
  role: "user" | "assistant";
  content: string;
  files: FileView[];
  sources: Source[];
  runId: string | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationView {
  messages: MessageView[];
  runs: RunView[];
}

export type FileOrigin = "upload" | "generated";
export type FileStatus = "uploading" | "ready" | "rejected";

export interface FilePreview {
  text: string;
  /** True when the file continues after the preview. */
  more: boolean;
}

export interface FileView {
  id: string;
  name: string;
  mime: string;
  size: number;
  origin: FileOrigin;
  status: FileStatus;
  pages: number | null;
  /** False when no text could be read, e.g. a scanned PDF. */
  readable: boolean;
  warnings: string[];
  conversationId: string | null;
  runId: string | null;
  createdAt: string;
}

/* ------------------------------------------------------ memory and tasks */

export type MemoryStatus = "active" | "proposed";

export interface MemoryView {
  id: string;
  content: string;
  category: string;
  status: MemoryStatus;
  source: "user" | "assistant";
  sensitive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SearchHit {
  conversationId: string;
  title: string;
  messageId: string;
  role: "user" | "assistant";
  excerpt: string;
  createdAt: string;
}

export type TodoStatus = "open" | "done";
export type TodoPriority = "low" | "normal" | "high";

export interface TodoView {
  id: string;
  title: string;
  notes: string;
  status: TodoStatus;
  priority: TodoPriority;
  dueAt: string | null;
  remindAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

/* ----------------------------------------------------- models and usage */

/** How sure Mitra can be that a provider cannot charge the user. */
export type FreeGuarantee =
  /** Runs on the user's own computer. */
  | "local"
  /** The provider stops at the limit; nothing is billable without a separate upgrade by the user. */
  | "hard_stop"
  /** Every request carries a zero-price limit that the provider enforces. */
  | "price_capped"
  /** Free only while billing is off on the user's account, which the user confirms. */
  | "user_confirmed";

export type ModelAvailability = "available" | "cooldown" | "exhausted" | "blocked" | "off";

export interface ModelView {
  /** "provider/model" */
  ref: string;
  id: string;
  label: string;
  description: string;
  contextTokens: number;
  vision: boolean;
  availability: ModelAvailability;
  reason: string;
  availableAt: string | null;
  /** Published free limits, null where the provider does not publish a number. */
  limits: { rpm: number | null; rpd: number | null; tpm: number | null; tpd: number | null };
  usedToday: { requests: number; inputTokens: number; outputTokens: number };
  /** Remaining requests today as reported by the provider itself; null means unknown. */
  remainingRequests: number | null;
}

export interface ProviderView {
  id: string;
  name: string;
  tagline: string;
  guarantee: FreeGuarantee;
  /** Plain-language billing conditions the user confirms when adding a key. */
  conditions: string[];
  allowance: string;
  dataUse: string;
  keyUrl: string;
  sources: Array<{ label: string; url: string }>;
  verifiedOn: string;
  needsKey: boolean;
  connected: boolean;
  keyHint: string | null;
  enabled: boolean;
  /** The provider may use prompts to improve its products. */
  learnsFromData: boolean;
  /** Whether saved memories may be sent to this provider. */
  shareMemories: boolean;
  /** Included Claude credit: the monthly limit the user chose and what Mitra has used of it. */
  budget: { limitUsd: number; usedUsd: number } | null;
  /** Set when the provider cannot be used here, e.g. Ollama on a hosted deployment. */
  unavailableReason: string | null;
  models: ModelView[];
}

export interface UsageDay {
  day: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface UsageView {
  totals: { requests: number; inputTokens: number; outputTokens: number; listCostUsd: number; actualCostUsd: 0 };
  days: UsageDay[];
  byModel: Array<{ provider: string; model: string; label: string; requests: number; errors: number; inputTokens: number; outputTokens: number; estimated: boolean }>;
  runs: { completed: number; failed: number; other: number };
}

/* --------------------------------------------------- settings & security */

export interface SessionView {
  id: string;
  current: boolean;
  kind: "web" | "mobile";
  device: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface AuditView {
  id: number;
  event: string;
  detail: Record<string, unknown>;
  at: string;
}

export interface McpServerView {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasAuth: boolean;
  tools: Array<{ name: string; description: string; trusted: boolean }>;
}

export interface IntegrationsView {
  github: { connected: boolean; method: "token" | "oauth" | null; hint: string | null; oauthAvailable: boolean };
  /** Web search works without a key. A free key raises the allowance. */
  search: { connected: boolean; hint: string | null; usedThisMonth: number; monthlyLimit: number; pausedUntil: string | null };
}

/** first_run: nobody has an account yet. closed: this Mitra belongs to someone already. */
export type Registration = "first_run" | "open" | "closed";

/** What the app needs to know before anyone is signed in. */
export interface SetupView {
  ready: boolean;
  missing: Array<"database" | "secret" | "setupCode">;
  registration: Registration;
  needsSetupCode: boolean;
  version: string;
}

export interface ApiError {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

/** Shown word for word whenever no free model can take the request. */
export const ALLOWANCE_EXHAUSTED =
  "Free AI allowance exhausted. Please select another available model or try again after the reset.";
