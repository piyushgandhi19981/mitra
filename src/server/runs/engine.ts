import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { ALLOWANCE_EXHAUSTED, type RunStatus, type StreamEvent, type UserSettings } from "@/shared/types";
import { completeRun, loadConversation, type ConversationContext } from "../chat/service";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { errorMessage } from "../errors";
import { fileView } from "../files/service";
import type { ModelReply, ModelRequest } from "../gateway/call";
import { ModelFailure } from "../gateway/errors";
import { type Candidate, generate, type ModelNeeds, NoModelError } from "../gateway/router";
import { log } from "../log";
import { recallFor } from "../memory/service";
import { settingsOf } from "../settings/service";
import { estimateTokens } from "../text/terms";
import { allTools, describeForModel, toolsInGroups } from "../tools/registry";
import type { ToolContext, ToolDefinition, ToolGroup } from "../tools/types";
import { urlOrigin } from "../tools/known-urls";
import { chatGroups, looksLikeTask } from "./intent";
import { releaseLease, renewLease } from "./lease";
import { PLAN_DESCRIPTIONS, PLAN_TOOL, planInput, STEP_TOOL, stepInput } from "./plan";
import { buildInstructions, type PromptInput } from "./prompt";
import { RunSession } from "./session";
import { parseInput, runToolCall } from "./tool-runner";
import { historyMessages, messageTokens, requestMessage, workMessages } from "./transcript";
import type { ToolCallRow } from "./views";

/**
 * The orchestrator. One call works on one run until it finishes, has to wait for the user, or runs
 * out of time. All progress is stored as it happens, so calling it again continues the same work.
 */

const LIMITS = { task: { model: 40, tools: 60 }, chat: { model: 14, tools: 20 } };
const BEAT_MS = 2_000;
const PARALLEL_TOOLS = 3;
/** Shorter waits for a free allowance happen in place; longer ones hand control back to the user. */
const MAX_WAIT_IN_PLACE_MS = 75_000;
/** Models with little room get fewer tools, because every tool description costs tokens. */
const TIGHT_BUDGET = 9_000;

type StopReason = "pause" | "cancel" | "deadline" | "lost";

class Stop extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

export interface EngineOptions {
  runId: string;
  lease: string;
  emit(event: StreamEvent): void;
  /** When the hosting platform ends this process. Work is handed over shortly before. */
  deadline?: Date;
}

export async function executeRun(options: EngineOptions): Promise<void> {
  const session = await RunSession.open(options.runId, options.emit);
  const engine = new Engine(session, options);
  await engine.run();
}

class Engine {
  private readonly stop = new AbortController();
  private readonly timers: NodeJS.Timeout[] = [];
  private lastBeat = Date.now();
  /** Model and tool calls done before this process took over. */
  private doneBefore = 0;
  private settings!: UserSettings;
  private userName = "";
  private conversation!: ConversationContext;
  private tools!: Map<string, ToolDefinition>;

  constructor(private readonly session: RunSession, private readonly options: EngineOptions) {}

  async run(): Promise<void> {
    let status: RunStatus = "running";
    this.startBeating();
    try {
      await this.prepare();
      await this.session.snapshot();
      status = await this.work();
    } catch (error) {
      status = await this.handleFailure(error);
    } finally {
      for (const timer of this.timers) clearInterval(timer);
      await releaseLease(this.options.runId, this.options.lease, Date.now() - this.lastBeat).catch((error: unknown) => log.error("Could not release the run", error));
      this.options.emit({ type: "end", status, reconnect: status === "running" || status === "queued" });
    }
  }

  private startBeating(): void {
    this.timers.push(setInterval(() => {
      const now = Date.now();
      const worked = now - this.lastBeat;
      this.lastBeat = now;
      renewLease(this.options.runId, this.options.lease, worked)
        .then((beat) => {
          if (!beat.held) this.stop.abort(new Stop("lost"));
          else if (beat.control) this.stop.abort(new Stop(beat.control));
        })
        .catch((error: unknown) => log.warn("Heartbeat failed", { error: errorMessage(error) }));
    }, BEAT_MS));
    const { deadline } = this.options;
    if (deadline) this.timers.push(setTimeout(() => this.stop.abort(new Stop("deadline")), Math.max(0, deadline.getTime() - Date.now() - 15_000)));
  }

  private get callsDone(): number {
    return this.session.run.modelCallCount + this.session.run.toolCallCount;
  }

  private async prepare(): Promise<void> {
    const { run } = this.session;
    this.doneBefore = this.callsDone;
    const db = await getDb();
    const [user] = await db.select().from(users).where(eq(users.id, run.userId)).limit(1);
    this.settings = settingsOf(user!);
    this.userName = user!.name;
    [this.conversation, this.tools] = await Promise.all([loadConversation(run), allTools(run.userId)]);
    // "auto" stays "auto" for quick questions, which lets the model still switch to a plan by itself.
    if (run.mode === "auto" && looksLikeTask(run.goal, this.conversation.files.length)) await this.session.update({ mode: "task" });
    if (run.control) throw new Stop(run.control);
    // Whatever was running when the last process stopped is looked at again.
    for (const call of this.session.calls.filter((entry) => entry.status === "running")) {
      if (this.tools.get(call.name)?.repeatable ?? true) await this.session.updateCall(call.id, { status: "pending" });
      else await this.session.updateCall(call.id, { status: "interrupted", output: "This action was interrupted and may or may not have finished. Check the current state before doing it again.", summary: "Interrupted", finishedAt: new Date() });
    }
  }

  private async work(): Promise<RunStatus> {
    for (;;) {
      this.stop.signal.throwIfAborted();
      if ((await this.runPendingTools()) === "waiting") {
        await this.session.update({ status: "waiting_approval" });
        return "waiting_approval";
      }
      this.stop.signal.throwIfAborted();
      const reply = await this.think();
      if (reply.toolCalls.length) {
        this.session.showDraft("");
        await this.session.addTurn(reply);
      } else if (await this.conclude(reply)) {
        return "completed";
      }
    }
  }

  /* ------------------------------------------------------- thinking */

  private get phase(): PromptInput["phase"] {
    const { run, steps } = this.session;
    const limits = run.mode === "task" ? LIMITS.task : LIMITS.chat;
    if (run.modelCallCount >= limits.model || run.toolCallCount >= limits.tools || this.session.stuck) return "wrap_up";
    if (run.mode !== "task") return "chat";
    return steps.length ? "work" : "plan";
  }

  private async think(): Promise<ModelReply> {
    const { session } = this;
    const prefix = this.unfinishedAnswer();
    let draft = prefix;
    if (session.run.draft !== prefix) session.showDraft(prefix);
    for (let waits = 0; ; waits += 1) {
      try {
        const images = this.conversation.images.length > 0;
        const needs: ModelNeeds = {
          preference: session.run.modelPreference,
          tier: session.run.mode === "task" ? "strong" : "fast",
          vision: images,
          minInput: session.run.mode === "task" ? 9_000 : 3_000,
          current: session.run.model ? `${session.run.provider}/${session.run.model}` : null,
        };
        const reply = await generate({
          userId: session.run.userId,
          runId: session.run.id,
          settings: this.settings,
          needs,
          signal: this.stop.signal,
          build: (candidate) => this.buildRequest(candidate),
          onText: (delta) => {
            draft += delta;
            session.showDraft(draft, delta);
          },
          onRestart: () => {
            draft = prefix;
            session.showDraft(draft);
          },
          onEvent: (type, data) => session.event(type, data),
        });
        await this.recordCall(reply);
        return { ...reply, text: prefix + reply.text };
      } catch (error) {
        if (!(error instanceof NoModelError) || !error.until || waits >= 3) throw error;
        const wait = error.until.getTime() - Date.now() + 1_000;
        if (wait > MAX_WAIT_IN_PLACE_MS) throw error;
        await session.event("model_error", { kind: "waiting", message: error.code === "allowance_exhausted" ? "Waiting for the free limit to reset." : error.message, retryInMs: Math.max(wait, 1_000) });
        await sleep(Math.max(wait, 1_000), undefined, { signal: this.stop.signal });
      }
    }
  }

  private async recordCall(reply: ModelReply & { candidate: Candidate }): Promise<void> {
    const { session } = this;
    const { run } = session;
    await session.update({
      provider: reply.candidate.connection.provider.id,
      model: reply.candidate.model.id,
      modelCallCount: run.modelCallCount + 1,
      inputTokens: run.inputTokens + reply.inputTokens,
      outputTokens: run.outputTokens + reply.outputTokens,
      listCostUsd: run.listCostUsd + (reply.listCostUsd ?? 0),
    });
    await session.event("model_call", { model: reply.candidate.ref, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, estimated: reply.estimated, durationMs: reply.durationMs });
  }

  private buildRequest(candidate: Candidate): ModelRequest {
    const { phase, session } = this;
    const canPlan = phase === "chat" && session.run.mode === "auto" && candidate.inputBudget >= TIGHT_BUDGET;
    const { provider, meta } = candidate.connection;
    const mayShare = this.settings.memoryEnabled && (meta.shareMemories ?? !provider.learnsFromData);
    const instructions = buildInstructions({
      name: this.userName, settings: this.settings, run: session.run, steps: session.steps, phase, canPlan,
      memories: mayShare ? recallFor(session.run.goal, this.conversation.memories, candidate.inputBudget * 0.08) : [],
    });
    const tools = describeForModel(this.offeredTools(phase, canPlan, candidate.inputBudget));
    const request = requestMessage(this.conversation.request, candidate.model.vision ? this.conversation.images : []);

    const fixed = estimateTokens(instructions) + estimateTokens(JSON.stringify(tools)) + messageTokens([request]);
    const free = Math.max(1_000, (candidate.inputBudget - fixed) * 0.92);
    const history = historyMessages(this.conversation.history, session.transcript.length ? free * 0.2 : free * 0.6);
    const work = workMessages(session.transcript, session.calls, free - messageTokens(history));
    return {
      instructions,
      messages: [...history, request, ...work],
      tools,
      toolChoice: phase === "plan" ? { type: "tool", toolName: PLAN_TOOL } : "auto",
      maxOutputTokens: candidate.model.maxOutput,
    };
  }

  private offeredTools(phase: PromptInput["phase"], canPlan: boolean, budget: number): Array<Pick<ToolDefinition, "name" | "description" | "input" | "schema">> {
    const plan = { name: PLAN_TOOL, description: PLAN_DESCRIPTIONS[PLAN_TOOL], input: planInput };
    const step = { name: STEP_TOOL, description: PLAN_DESCRIPTIONS[STEP_TOOL], input: stepInput };
    if (phase === "wrap_up") return [];
    if (phase === "plan") return [plan];

    const { run } = this.session;
    const { files } = this.conversation;
    const hasTables = files.some((file) => /csv|sheet|excel|tab-separated/.test(file.mime));
    const groups = new Set<ToolGroup>(phase === "work" ? (run.toolGroups as ToolGroup[]) : chatGroups(run.goal, { files: files.length, tables: hasTables }));
    if (phase === "work") {
      groups.add("files");
      if (files.length) groups.add("documents");
      if (hasTables) groups.add("data");
      // A plan without any lookup tool would have to rely on the model's memory.
      if (groups.size === 1) groups.add("web");
    }
    groups.add("connected");
    if (!this.settings.memoryEnabled) groups.delete("memory");
    const chosen = toolsInGroups(this.tools, [...groups]).filter((tool) => this.settings.memorySuggestions || tool.name !== "suggest_memory");
    const own = phase === "work" ? [step] : canPlan ? [plan] : [];
    return [...own, ...(budget < TIGHT_BUDGET ? chosen.filter((tool) => ESSENTIAL_TOOLS.has(tool.name)) : chosen)];
  }

  /* --------------------------------------------------------- acting */

  private async runPendingTools(): Promise<"done" | "waiting"> {
    const open = this.session.calls.filter((call) => call.status === "pending" || call.status === "awaiting_approval");
    if (!open.length) return "done";
    let waiting = false;
    for (const group of batches(open, (call) => this.canRunTogether(call))) {
      const outcomes = await Promise.all(group.map((call) => this.act(call)));
      waiting ||= outcomes.includes("waiting");
    }
    return waiting ? "waiting" : "done";
  }

  /** Lookups may overlap. Anything that changes something runs alone and in order. */
  private canRunTogether(call: ToolCallRow): boolean {
    return this.tools.get(call.name)?.risk === "read";
  }

  private async act(call: ToolCallRow): Promise<"finished" | "waiting"> {
    this.stop.signal.throwIfAborted();
    if (call.name === PLAN_TOOL) return this.makePlan(call);
    if (call.name === STEP_TOOL) return this.completeStep(call);
    return runToolCall(this.session, this.tools.get(call.name), call, this.toolContext());
  }

  private toolContext(): ToolContext {
    const { session } = this;
    const { run } = session;
    return {
      userId: run.userId, runId: run.id, conversationId: run.conversationId, timezone: this.settings.timezone, signal: this.stop.signal,
      addSource: (source) => session.addSource(source),
      sources: () => session.sources,
      fileCreated: (file) => {
        session.send({ type: "file", file: fileView(file) });
        session.event("file_created", { name: file.name }).catch(() => undefined);
      },
      urlOrigin: (url) => urlOrigin(url, { userId: run.userId, conversationId: run.conversationId, calls: session.calls }),
    };
  }

  private async makePlan(call: ToolCallRow): Promise<"finished"> {
    const input = parseInput({ input: planInput }, call.input);
    const now = new Date();
    const failedBefore = this.session.calls.some((entry) => entry.name === PLAN_TOOL && entry.status === "error");
    if (!input.success && !failedBefore) {
      await this.session.updateCall(call.id, { status: "error", output: "The plan was not complete. Give an objective and a list of steps, each with a title.", summary: "Plan was corrected", finishedAt: now });
      return "finished";
    }
    if (this.session.steps.length) {
      await this.session.updateCall(call.id, { status: "done", output: "There is already a plan. Continue with the active step.", summary: "Plan kept", finishedAt: now });
      return "finished";
    }
    // Some small models never get the form right. Then the request itself becomes the only step, so work can start.
    const { goal } = this.session.run;
    const plan = input.success ? input.data : { objective: goal || "Task", steps: [{ title: goal || "Task" }], tool_groups: chatGroups(goal, { files: this.conversation.files.length, tables: false }) };
    await this.session.startPlan(planInput.parse(plan));
    await this.session.updateCall(call.id, { status: "done", output: `Plan saved. Step 1 is active: ${this.session.activeStep?.title ?? ""}`, summary: `${this.session.steps.length} steps`, finishedAt: now });
    return "finished";
  }

  private async completeStep(call: ToolCallRow): Promise<"finished"> {
    const input = stepInput.safeParse(call.input);
    const { outcome, findings } = input.success ? input.data : { outcome: "done" as const, findings: "" };
    const finished = this.session.activeStep;
    const next = await this.session.finishStep(outcome, findings);
    const output = !finished ? "All steps are already finished. Write the final answer now." : next ? `Saved. Now active: ${next.title}` : "Saved. All steps are finished. Write the final answer now, without calling a tool.";
    await this.session.updateCall(call.id, { status: "done", output, summary: finished?.title ?? "Nothing to finish", finishedAt: new Date() });
    return "finished";
  }

  /* ------------------------------------------------------ finishing */

  /** The beginning of an answer that was cut off by the model's length limit, if one is being continued. */
  private unfinishedAnswer(): string {
    const parts: string[] = [];
    for (let index = this.session.transcript.length - 1; index > 0; index -= 2) {
      const [answer, note] = [this.session.transcript[index - 1]!, this.session.transcript[index]!];
      if (note.kind !== "note" || note.text !== CONTINUE_NOTE || answer.kind !== "assistant" || typeof answer.message.content === "string") break;
      parts.unshift(answer.message.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
    }
    return parts.join("");
  }

  /** Decides whether the model's text is the final answer. */
  private async conclude(reply: ModelReply): Promise<boolean> {
    const { session } = this;
    const { run } = session;
    if (reply.truncated && run.nudges < 4) {
      await session.addTurn({ ...reply, toolCalls: [] });
      await session.addNote(CONTINUE_NOTE);
      await session.update({ nudges: run.nudges + 1, draft: reply.text });
      return false;
    }
    if (this.phase === "plan") {
      // The model answered instead of planning. Its answer still counts if it did so twice.
      if (run.nudges < 1) return this.nudge("Call create_plan first.");
      await session.update({ mode: "chat" });
    }
    const open = session.openSteps;
    if (open.length > 1 && run.nudges < 2 && this.phase !== "wrap_up") {
      return this.nudge(`These steps are still open: ${open.map((step) => step.title).join("; ")}. Continue with the active step, or call complete_step for steps that are done or not needed. Then give the final answer.`);
    }
    // The last step is usually "write it up", which the answer itself completes.
    if (open.length === 1) await session.finishStep("done", "");
    while (session.activeStep) await session.finishStep("skipped", "");

    const message = await completeRun(session.run, reply.text.trim(), session.sources);
    await session.update({ status: "completed", draft: "", error: null, finishedAt: new Date() });
    await session.event("completed", { files: message.files.length });
    session.send({ type: "message", message });
    return true;
  }

  private async nudge(text: string): Promise<false> {
    await this.session.addNote(text);
    await this.session.update({ nudges: this.session.run.nudges + 1 });
    this.session.showDraft("");
    await this.session.event("nudged", {});
    return false;
  }

  /* ------------------------------------------------------- stopping */

  private async handleFailure(error: unknown): Promise<RunStatus> {
    const { session } = this;
    const reason = this.stop.signal.aborted ? (this.stop.signal.reason as Stop).reason : error instanceof Stop ? error.reason : null;
    if (reason === "lost") return "running";
    if (reason === "deadline") {
      if (this.callsDone > this.doneBefore) {
        await session.event("checkpoint", {});
        return "running";
      }
      // Trying the same thing again would only use up the allowance.
      return this.fail("too_slow", "This step takes longer than the hosting allows. Choose a faster model or ask for something smaller.");
    }
    if (reason === "pause") {
      await session.update({ status: "paused", control: null });
      await session.event("paused", {});
      return "paused";
    }
    if (reason === "cancel") {
      await session.update({ status: "cancelled", control: null, draft: "", finishedAt: new Date() });
      await session.event("cancelled", {});
      return "cancelled";
    }
    if (error instanceof NoModelError && error.code === "allowance_exhausted") {
      await session.update({ status: "waiting_quota", draft: "", error: { code: error.code, message: ALLOWANCE_EXHAUSTED, retryable: true, retryAt: error.until?.toISOString() } });
      await session.event("quota_exhausted", { retryAt: error.until?.toISOString() ?? null });
      return "waiting_quota";
    }
    const known = error instanceof NoModelError || error instanceof ModelFailure;
    if (!known) log.error("Run failed", error, { runId: session.run.id });
    return known ? this.fail(error.code, error.message) : this.fail("internal", "Something went wrong while working on this. Your progress is saved, so you can try again.");
  }

  private async fail(code: string, message: string): Promise<RunStatus> {
    await this.session.update({ status: "failed", draft: "", error: { code, message, retryable: true }, finishedAt: new Date() });
    await this.session.event("failed", { reason: message });
    return "failed";
  }
}

const CONTINUE_NOTE = "Continue exactly where you stopped. Do not repeat anything.";
const ESSENTIAL_TOOLS = new Set(["web_search", "read_webpage", "read_document", "search_documents", "create_document", "create_spreadsheet", "analyze_data", "create_tasks", "list_tasks", "get_weather"]);

/** Neighbouring calls that may overlap are grouped, everything else stays on its own. */
function batches<T>(items: T[], together: (item: T) => boolean): T[][] {
  const groups: T[][] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.length < PARALLEL_TOOLS && together(item) && together(last[0]!)) last.push(item);
    else groups.push([item]);
  }
  return groups;
}
