import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import type { StreamEvent } from "@/shared/types";
import { startUpload, savePart, finishUpload } from "@/server/files/service";
import { chatSchema, startChat } from "@/server/chat/service";
import { streamRun } from "@/server/runs/stream";

/** Everything needed to run complete tasks in a test: a scripted model, uploads and the live view. */

export interface Turn {
  text?: string;
  tools?: Array<{ name: string; arguments: Record<string, unknown> }>;
  delay?: number;
  pace?: number;
  status?: number;
  error?: string;
}

export interface ScriptedModel {
  /** Replaces everything the model will say next. */
  says(...turns: Turn[]): Promise<void>;
  /** What the app has sent to the model. */
  requests(): Promise<Array<{ messages: Array<{ role: string; content: string }>; tools?: Array<{ function: { name: string } }> }>>;
  stop(): void;
}

export async function startScriptedModel(port: number): Promise<ScriptedModel> {
  const child: ChildProcess = spawn(process.execPath, [path.resolve(import.meta.dirname, "scripted-model.mjs"), String(port)], { stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  process.env.OLLAMA_URL = base;
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${base}/api/tags`).then((response) => response.ok, () => false)) break;
    if (attempt > 100) throw new Error("The scripted model did not start");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return {
    async says(...turns) {
      await fetch(`${base}/script`, { method: "POST", body: JSON.stringify({ reset: true, turns }) });
    },
    async requests() {
      return (await fetch(`${base}/requests`)).json();
    },
    stop() {
      child.kill();
    },
  };
}

export async function upload(userId: string, name: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const { id } = await startUpload(userId, { name, size: bytes.length });
  await savePart(userId, id, 0, bytes);
  return finishUpload(userId, id);
}

export async function ask(userId: string, message: string, options: { fileIds?: string[]; mode?: "auto" | "chat" | "task"; conversationId?: string } = {}) {
  return startChat(userId, chatSchema.parse({ message, ...options }));
}

export interface Watcher {
  events: StreamEvent[];
  /** Resolves when the stream ends and all work is saved. */
  done: Promise<StreamEvent[]>;
  until(test: (event: StreamEvent) => boolean): Promise<StreamEvent>;
}

/** Opens the live view of a run, which also does the work. */
export function watch(userId: string, runId: string, options: { deadline?: Date } = {}): Watcher {
  const events: StreamEvent[] = [];
  const waiting: Array<{ test: (event: StreamEvent) => boolean; resolve: (event: StreamEvent) => void }> = [];
  const work: Array<Promise<unknown>> = [];
  const stream = streamRun({ userId, runId, signal: new AbortController().signal, deadline: options.deadline, keepAlive: (promise) => work.push(promise) });
  const done = (async () => {
    let rest = "";
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const lines = (rest + decoder.decode(part.value, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines.filter((entry) => entry.trim())) {
        const event = JSON.parse(line) as StreamEvent;
        events.push(event);
        for (const entry of [...waiting]) {
          if (!entry.test(event)) continue;
          waiting.splice(waiting.indexOf(entry), 1);
          entry.resolve(event);
        }
      }
    }
    await Promise.all(work);
    return events;
  })();
  return {
    events,
    done,
    until: (test) => {
      const seen = events.find(test);
      return seen ? Promise.resolve(seen) : new Promise((resolve) => waiting.push({ test, resolve }));
    },
  };
}

export const plan = (...steps: string[]): Turn => ({
  tools: [{ name: "create_plan", arguments: { objective: "Finish the test task", assumptions: [], deliverables: ["A result"], tool_groups: ["documents", "data", "files", "tasks"], steps: steps.map((title) => ({ title, detail: "" })) } }],
});
