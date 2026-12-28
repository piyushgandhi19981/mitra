import type { ModelMessage, ToolModelMessage, UserModelMessage } from "ai";
import { estimateTokens, truncate } from "../text/terms";
import type { TranscriptEntry } from "./session";
import type { ToolCallRow } from "./views";

/**
 * Turns the stored work of a run into messages for a model, within that model's limits.
 * Nothing is lost when something does not fit: the full results stay in the database, and the
 * findings of finished steps are part of the instructions.
 */

export interface HistoryItem {
  role: "user" | "assistant";
  content: string;
}

interface Turn {
  messages: ModelMessage[];
  tokens: number;
}

const SHORT_RESULT_TOKENS = 120;

function resultMessage(calls: ToolCallRow[], maxTokens: number): ToolModelMessage | null {
  if (!calls.length) return null;
  return {
    role: "tool",
    content: calls.map((call) => ({
      type: "tool-result",
      toolCallId: call.callId,
      toolName: call.name,
      output: { type: call.status === "done" ? "text" : "error-text", value: shorten(call.output || "No output.", maxTokens) },
    })),
  };
}

function shorten(text: string, maxTokens: number): string {
  const tokens = estimateTokens(text);
  if (tokens <= maxTokens) return text;
  return `${truncate(text, Math.floor((text.length * maxTokens) / tokens))}\n[Shortened to save space. Call the tool again if you need the rest.]`;
}

/** Work so far, newest first in importance: recent results in full, older ones short, the oldest dropped. */
export function workMessages(transcript: TranscriptEntry[], calls: ToolCallRow[], budget: number): ModelMessage[] {
  const byCallId = new Map(calls.map((call) => [call.callId, call]));
  const kept: Turn[] = [];
  let used = 0;
  let dropped = false;
  for (const entry of [...transcript].reverse()) {
    // Two results of a turn share what is left, so one huge page cannot push out everything else.
    const recent = used < budget * 0.6;
    const turn = toTurn(entry, byCallId, recent ? Math.max(SHORT_RESULT_TOKENS, (budget - used) * 0.45) : SHORT_RESULT_TOKENS);
    if (used + turn.tokens > budget && kept.length) {
      dropped = true;
      break;
    }
    used += turn.tokens;
    kept.push(turn);
  }
  const messages = kept.reverse().flatMap((turn) => turn.messages);
  return dropped ? [{ role: "user", content: "[Earlier work is not shown here. Its results are in the findings of the finished steps.]" }, ...messages] : messages;
}

function toTurn(entry: TranscriptEntry, calls: Map<string, ToolCallRow>, resultTokens: number): Turn {
  if (entry.kind === "note") return { messages: [{ role: "user", content: entry.text }], tokens: estimateTokens(entry.text) };
  const parts = Array.isArray(entry.message.content) ? entry.message.content : [];
  const made = parts.flatMap((part) => (part.type === "tool-call" ? [calls.get(part.toolCallId)] : [])).filter((call) => call !== undefined);
  const results = resultMessage(made, resultTokens / Math.max(made.length, 1));
  const messages: ModelMessage[] = results ? [entry.message, results] : [entry.message];
  return { messages, tokens: estimateTokens(JSON.stringify(messages)) };
}

/** Earlier messages of the conversation, the most recent ones first to be kept. */
export function historyMessages(history: HistoryItem[], budget: number): ModelMessage[] {
  const kept: ModelMessage[] = [];
  let used = 0;
  for (const [index, item] of [...history].reverse().entries()) {
    const content = shorten(item.content, index < 2 ? budget * 0.5 : budget * 0.2);
    const tokens = estimateTokens(content);
    if (used + tokens > budget) break;
    used += tokens;
    kept.push({ role: item.role, content });
  }
  kept.reverse();
  // Several providers insist that a conversation starts with the user.
  while (kept[0]?.role === "assistant") kept.shift();
  return kept;
}

export interface ImagePart {
  data: Uint8Array;
  mediaType: string;
}

export function requestMessage(text: string, images: ImagePart[]): UserModelMessage {
  if (!images.length) return { role: "user", content: text };
  return { role: "user", content: [{ type: "text", text }, ...images.map((image) => ({ type: "file" as const, data: image.data, mediaType: image.mediaType }))] };
}

export const messageTokens = (messages: ModelMessage[]): number =>
  messages.reduce((sum, message) => {
    if (typeof message.content === "string") return sum + estimateTokens(message.content);
    const text = message.content.map((part) => (part.type === "file" ? "" : JSON.stringify(part))).join("");
    // Images cost roughly a page of text each.
    return sum + estimateTokens(text) + message.content.filter((part) => part.type === "file").length * 1_200;
  }, 0);
