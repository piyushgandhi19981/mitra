import "server-only";
import { APICallError, type LanguageModelV4, type LanguageModelV4CallOptions, type LanguageModelV4Prompt, type LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { newId } from "../ids";

/**
 * Talks to Ollama's own API instead of its OpenAI-compatible one, for two reasons:
 * only the native API can set the context size (the default of 4K tokens silently cuts off
 * instructions and tools), and its JSON-schema output lets even small models follow a forced tool call.
 */

interface OllamaMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: string[];
  tool_calls?: Array<{ function: { name: string; arguments: unknown } }>;
  tool_name?: string;
}

interface OllamaChunk {
  message?: { content?: string; thinking?: string; tool_calls?: Array<{ function: { name: string; arguments: unknown } }> };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

export interface OllamaOptions {
  origin: string;
  model: string;
  contextTokens: number;
  /** Models that can think out loud must be told not to, or simple steps take minutes on a laptop. */
  canThink: boolean;
  fetch: typeof fetch;
}

export function createOllamaModel(options: OllamaOptions): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "ollama",
    modelId: options.model,
    supportedUrls: {},
    doGenerate() {
      throw new Error("Only streaming is used.");
    },
    async doStream(call) {
      const url = `${options.origin}/api/chat`;
      const { body, forcedTool } = buildRequest(options, call);
      const response = await options.fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: call.abortSignal });
      if (!response.ok || !response.body) {
        const responseBody = await response.text();
        throw new APICallError({ message: errorText(responseBody) ?? `Ollama answered with status ${response.status}`, url, requestBodyValues: {}, statusCode: response.status, responseBody });
      }
      return { stream: response.body.pipeThrough(new TextDecoderStream()).pipeThrough(splitLines()).pipeThrough(toParts(url, forcedTool)) };
    },
  };
}

function buildRequest(options: OllamaOptions, call: LanguageModelV4CallOptions) {
  const functions = (call.tools ?? []).filter((tool) => tool.type === "function");
  const choice = call.toolChoice;
  const forcedTool = choice?.type === "tool" ? functions.find((tool) => tool.name === choice.toolName) : undefined;
  const messages = call.prompt.flatMap(toMessages);
  if (forcedTool) {
    messages.push({ role: "user", content: `Reply only with the JSON input for "${forcedTool.name}". ${forcedTool.description ?? ""}` });
  }
  return {
    forcedTool: forcedTool?.name ?? null,
    body: {
      model: options.model,
      messages,
      stream: true,
      ...(options.canThink ? { think: false } : {}),
      ...(forcedTool ? { format: forcedTool.inputSchema } : {}),
      ...(!forcedTool && functions.length && choice?.type !== "none"
        ? { tools: functions.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })) }
        : {}),
      keep_alive: "15m",
      options: { num_ctx: options.contextTokens, num_predict: call.maxOutputTokens, temperature: call.temperature ?? 0.4 },
    },
  };
}

function toMessages(message: LanguageModelV4Prompt[number]): OllamaMessage[] {
  if (message.role === "system") return [{ role: "system", content: message.content }];
  if (message.role === "user") {
    const images = message.content.flatMap((part) => (part.type === "file" && part.mediaType.startsWith("image") ? [imageData(part.data)] : [])).filter((data) => data !== null);
    const content = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    return [{ role: "user", content, ...(images.length ? { images } : {}) }];
  }
  if (message.role === "assistant") {
    const content = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
    const calls = message.content.flatMap((part) => (part.type === "tool-call" ? [{ function: { name: part.toolName, arguments: part.input } }] : []));
    return [{ role: "assistant", content, ...(calls.length ? { tool_calls: calls } : {}) }];
  }
  return message.content.flatMap((part) =>
    part.type === "tool-result" ? [{ role: "tool" as const, tool_name: part.toolName, content: "value" in part.output ? (typeof part.output.value === "string" ? part.output.value : JSON.stringify(part.output.value)) : "" }] : [],
  );
}

function imageData(data: unknown): string | null {
  const value = data !== null && typeof data === "object" && "data" in data ? data.data : data;
  if (typeof value === "string") return value;
  return value instanceof Uint8Array ? Buffer.from(value).toString("base64") : null;
}

function splitLines(): TransformStream<string, string> {
  let rest = "";
  return new TransformStream({
    transform(chunk, controller) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) controller.enqueue(line);
    },
    flush(controller) {
      if (rest.trim()) controller.enqueue(rest);
    },
  });
}

function toParts(url: string, forcedTool: string | null): TransformStream<string, LanguageModelV4StreamPart> {
  let openText = false;
  let calledTool = false;
  let forcedJson = "";
  return new TransformStream({
    start(controller) {
      controller.enqueue({ type: "stream-start", warnings: [] });
    },
    transform(line, controller) {
      const chunk = JSON.parse(line) as OllamaChunk;
      if (chunk.error) {
        controller.enqueue({ type: "error", error: new APICallError({ message: chunk.error, url, requestBodyValues: {}, statusCode: 500, responseBody: line }) });
        return;
      }
      const text = chunk.message?.content ?? "";
      if (forcedTool) forcedJson += text;
      else if (text) {
        if (!openText) controller.enqueue({ type: "text-start", id: "text" });
        openText = true;
        controller.enqueue({ type: "text-delta", id: "text", delta: text });
      }
      for (const call of chunk.message?.tool_calls ?? []) {
        calledTool = true;
        controller.enqueue({ type: "tool-call", toolCallId: newId("call"), toolName: call.function.name, input: typeof call.function.arguments === "string" ? call.function.arguments : JSON.stringify(call.function.arguments ?? {}) });
      }
      if (!chunk.done) return;
      if (openText) controller.enqueue({ type: "text-end", id: "text" });
      if (forcedTool) controller.enqueue({ type: "tool-call", toolCallId: newId("call"), toolName: forcedTool, input: forcedJson });
      controller.enqueue({
        type: "finish",
        finishReason: { unified: chunk.done_reason === "length" ? "length" : calledTool || forcedTool ? "tool-calls" : "stop", raw: chunk.done_reason },
        usage: {
          inputTokens: { total: chunk.prompt_eval_count, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: chunk.eval_count, text: undefined, reasoning: undefined },
        },
      });
    },
  });
}

function errorText(body: string): string | null {
  try {
    return (JSON.parse(body) as { error?: string }).error ?? null;
  } catch {
    return null;
  }
}
