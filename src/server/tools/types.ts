import type { z } from "zod";
import type { Source } from "@/shared/types";
import type { FileRow } from "../files/service";

/** The contract every tool follows, whether it is built in or comes from an MCP server. */

export const TOOL_GROUPS = {
  web: "search the web, read pages, Wikipedia and research papers",
  documents: "read, search and compare uploaded files",
  data: "inspect tables (CSV, Excel) and calculate with them",
  files: "create Word, PDF, PowerPoint and Excel files",
  github: "read GitHub repositories, issues and pull requests",
  code: "analyse source code and run small JavaScript snippets",
  tasks: "the user's to-do list and reminders",
  memory: "saved memories and earlier conversations",
  travel: "weather, places, travel guides, currency and public holidays",
  connected: "tools from the user's own MCP servers",
} as const;

export type ToolGroup = keyof typeof TOOL_GROUPS;
export const TOOL_GROUP_NAMES = Object.keys(TOOL_GROUPS) as [ToolGroup, ...ToolGroup[]];

export type UrlOrigin = "search" | "seen" | null;

export type NewSource = Omit<Source, "id" | "retrievedAt">;

export interface ToolContext {
  userId: string;
  runId: string;
  conversationId: string;
  timezone: string;
  signal: AbortSignal;
  /** Registers something the answer may cite and returns its number, e.g. 3 for "[3]". */
  addSource(source: NewSource): number;
  /** Sources collected so far, used for the reference list of generated files. */
  sources(): Source[];
  /** Announces a new file to the user. */
  fileCreated(file: FileRow): void;
  /** Where this exact address was seen before: in a search result, elsewhere (user, opened page), or nowhere. */
  urlOrigin(url: string): Promise<UrlOrigin>;
}

export interface ToolResult {
  /** What the model reads. */
  text: string;
  /** One line for the activity view, e.g. "8 results". */
  summary: string;
  /** Web addresses contained in the result. They may be opened later without asking. */
  urls?: string[];
}

export interface ApprovalRequest {
  title: string;
  reason: string;
  details: Array<{ label: string; value: string }>;
}

export interface ToolDefinition<Input = unknown> {
  name: string;
  /** Shown to the user while the tool runs, e.g. "Searching the web". */
  title: string;
  group: ToolGroup;
  /** Tells the model when to use the tool. */
  description: string;
  input: z.ZodType<Input>;
  /** JSON Schema for tools whose schema is not written in Zod (MCP). */
  schema?: Record<string, unknown>;
  /**
   * read: only looks things up. write: adds something inside Mitra.
   * consequential: changes or removes something, so it always needs the user's approval.
   */
  risk: "read" | "write" | "consequential";
  /** Safe to run twice, so it may be repeated after a temporary failure or an interruption. */
  repeatable: boolean;
  timeoutMs?: number;
  /** The result contains text written by strangers and is handed to the model as data only. */
  untrusted?: boolean;
  /** Returns what to ask the user, or null when no approval is needed. Required for consequential tools. */
  approval?(input: Input, context: ToolContext): Promise<ApprovalRequest | null>;
  run(input: Input, context: ToolContext): Promise<ToolResult>;
}

/** Keeps the input type of a tool while it is defined, and drops it for the registry. */
export const defineTool = <Input>(tool: ToolDefinition<Input>): ToolDefinition => tool as unknown as ToolDefinition;
