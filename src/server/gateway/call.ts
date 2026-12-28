import "server-only";
import { type AssistantModelMessage, type ModelMessage, streamText, type ToolChoice, type ToolSet } from "ai";
import { audit } from "../security/audit";
import { estimateTokens } from "../text/terms";
import type { CatalogModel } from "./catalog";
import { classify, ModelFailure } from "./errors";
import { FreeOnlyViolation } from "./guard";
import { buildModel, type Connection } from "./providers";
import { blockProvider, listCost, recordCall, saveReported } from "./quota";

/** One streamed request to one model: timing, usage accounting and error translation. */

export interface ModelRequest {
  instructions: string;
  messages: ModelMessage[];
  tools: ToolSet;
  toolChoice: ToolChoice<ToolSet>;
  maxOutputTokens: number;
}

export interface RequestedTool {
  callId: string;
  name: string;
  input: unknown;
  /** Set when the model produced something that is not valid JSON or not a known tool. */
  problem: string | null;
}

export interface ModelReply {
  text: string;
  toolCalls: RequestedTool[];
  /** The assistant turn exactly as it must be replayed later, without private reasoning. */
  message: AssistantModelMessage;
  truncated: boolean;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
  listCostUsd: number | null;
  durationMs: number;
}

export interface CallContext {
  userId: string;
  runId: string | null;
  signal: AbortSignal;
  onText(delta: string): void;
}

/** A hosted model that says nothing for two minutes is stuck. A laptop may need long to read a big prompt. */
const SILENCE_MS = { hosted: 120_000, local: 15 * 60_000 };
/** Groq's Free plan allows far fewer tokens per minute. A higher limit means the account can be billed. */
const GROQ_FREE_TOKENS_PER_MINUTE = 60_000;

export async function callModel(connection: Connection, model: CatalogModel, request: ModelRequest, context: CallContext): Promise<ModelReply> {
  const provider = connection.provider.id;
  const started = Date.now();
  const silence = new AbortController();
  const silenceMs = provider === "ollama" ? SILENCE_MS.local : SILENCE_MS.hosted;
  let timer = setTimeout(() => silence.abort(), silenceMs);
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => silence.abort(), silenceMs);
  };

  let text = "";
  const toolCalls: RequestedTool[] = [];
  const record = (values: Pick<Parameters<typeof recordCall>[0], "status" | "inputTokens" | "outputTokens" | "estimated" | "listCostUsd"> & { errorCode?: string }) =>
    recordCall({ userId: context.userId, runId: context.runId, provider, model: model.id, durationMs: Date.now() - started, ...values });
  const estimatedInput = () => estimateTokens(request.instructions) + estimateTokens(JSON.stringify(request.messages)) + estimateTokens(JSON.stringify(request.tools));

  try {
    const result = streamText({
      model: buildModel(connection, model, (response) => inspectResponse(context.userId, connection, model, response)),
      instructions: request.instructions,
      messages: request.messages,
      tools: request.tools,
      toolChoice: request.toolChoice,
      maxOutputTokens: Math.min(request.maxOutputTokens, model.maxOutput),
      maxRetries: 0,
      abortSignal: AbortSignal.any([context.signal, silence.signal]),
      onError: () => undefined,
      ...reasoningOptions(connection, model),
    });
    for await (const part of result.stream) {
      alive();
      if (part.type === "text-delta") {
        text += part.text;
        context.onText(part.text);
      } else if (part.type === "tool-call") {
        toolCalls.push({ callId: part.toolCallId, name: part.toolName, input: part.input, problem: part.invalid ? "The input was not valid JSON or the tool does not exist." : null });
      } else if (part.type === "error") {
        throw part.error;
      } else if (part.type === "abort") {
        throw new DOMException("Aborted", "AbortError");
      }
    }
    const [usage, finishReason, produced] = await Promise.all([result.usage, result.finishReason, result.responseMessages]);
    if (finishReason === "content-filter") throw new ModelFailure({ kind: "refused", message: "The model declined to answer this request.", scope: "model" });
    if (!text.trim() && !toolCalls.length) throw new ModelFailure({ kind: "overloaded", message: "The model returned an empty answer.", scope: "model" });

    const estimated = usage.inputTokens === undefined || usage.outputTokens === undefined;
    const inputTokens = usage.inputTokens ?? estimatedInput();
    const outputTokens = usage.outputTokens ?? estimateTokens(text) + estimateTokens(JSON.stringify(toolCalls));
    const listCostUsd = listCost(model, inputTokens, outputTokens);
    await record({ status: "ok", inputTokens, outputTokens, estimated, listCostUsd });
    await assertNotCharged(context.userId, connection, usage.raw);
    return { text, toolCalls, message: replayable(produced), truncated: finishReason === "length", inputTokens, outputTokens, estimated, listCostUsd, durationMs: Date.now() - started };
  } catch (error) {
    if (context.signal.aborted) {
      await record({ status: "aborted", inputTokens: estimatedInput(), outputTokens: estimateTokens(text), estimated: true, listCostUsd: null });
      throw new DOMException("Aborted", "AbortError");
    }
    const failure = silence.signal.aborted ? { kind: "overloaded" as const, message: "The model stopped answering.", scope: "model" as const } : classify(provider, error);
    await record({ status: "error", errorCode: failure.kind, inputTokens: 0, outputTokens: 0, estimated: false, listCostUsd: null });
    if (error instanceof FreeOnlyViolation) await audit("guard.blocked", context.userId, { provider, model: model.id, reason: error.message });
    throw new ModelFailure(failure);
  } finally {
    clearTimeout(timer);
  }
}

/** Long hidden reasoning burns through free allowances, so it is kept to a minimum everywhere. */
function reasoningOptions(connection: Connection, model: CatalogModel) {
  if (connection.provider.id === "gemini") return { reasoning: model.tier === "fast" ? "minimal" as const : "low" as const };
  if (connection.provider.id === "anthropic") return { providerOptions: { anthropic: { thinking: { type: "disabled" as const }, effort: "low" as const } } };
  return {};
}

function replayable(produced: ModelMessage[]): AssistantModelMessage {
  const parts = produced.flatMap((message) => {
    if (message.role !== "assistant") return [];
    return typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
  });
  return { role: "assistant", content: parts.filter((part) => (part.type === "text" && part.text !== "") || part.type === "tool-call") };
}

/** Reads what the provider itself reports about the remaining allowance. */
function inspectResponse(userId: string, connection: Connection, model: CatalogModel, response: Response): void {
  if (connection.provider.id !== "groq") return;
  const header = (name: string) => {
    const value = Number(response.headers.get(name) ?? Number.NaN);
    return Number.isFinite(value) ? value : undefined;
  };
  if ((header("x-ratelimit-limit-tokens") ?? 0) > GROQ_FREE_TOKENS_PER_MINUTE) {
    void blockProvider(userId, "groq", "This Groq account looks like a paid plan, so Mitra switched it off. Use an account on the Free plan.");
  }
  const remainingRequests = header("x-ratelimit-remaining-requests");
  if (remainingRequests !== undefined) void saveReported(userId, "groq", model.id, { remainingRequests, limitRequests: header("x-ratelimit-limit-requests") });
}

/** OpenRouter reports the cost of every request. Anything above zero must never happen, so it stops everything. */
async function assertNotCharged(userId: string, connection: Connection, raw: unknown): Promise<void> {
  const cost = Number((raw as { cost?: unknown } | undefined)?.cost ?? 0);
  if (!(cost > 0)) return;
  await blockProvider(userId, connection.provider.id, "This provider reported a cost for a request that should be free, so Mitra switched it off.");
  await audit("guard.blocked", userId, { provider: connection.provider.id, cost });
}
