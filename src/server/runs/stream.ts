import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { eq, max } from "drizzle-orm";
import { ACTIVE_RUN_STATUSES, type StreamEvent } from "@/shared/types";
import { getDb } from "../db/client";
import { runEvents } from "../db/schema";
import { log } from "../log";
import { getRun } from "./control";
import { executeRun } from "./engine";
import { acquireLease } from "./lease";
import { runView, type RunRow } from "./views";

/**
 * The live view of a run. The first viewer's request also does the work; everyone else follows along
 * from the database. The work does not depend on the viewer: closing the page does not stop it.
 */

const POLL_MS = 1_200;
const KEEP_ALIVE_MS = 15_000;

interface StreamOptions {
  userId: string;
  runId: string;
  /** Fires when the viewer leaves. */
  signal: AbortSignal;
  deadline?: Date;
  /** Keeps the process alive until the work is saved, even without a viewer. */
  keepAlive(work: Promise<unknown>): void;
}

export function streamRun(options: StreamOptions): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let timer: NodeJS.Timeout | undefined;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const write = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          open = false;
        }
      };
      const emit = (event: StreamEvent) => write(`${JSON.stringify(event)}\n`);
      const close = () => {
        clearInterval(timer);
        if (!open) return;
        open = false;
        try {
          controller.close();
        } catch {
          // The viewer has already left.
        }
      };
      timer = setInterval(() => write("\n"), KEEP_ALIVE_MS);
      const work = follow(options, emit)
        .catch((error: unknown) => {
          log.error("Stream failed", error, { runId: options.runId });
          emit({ type: "end", status: "running", reconnect: true });
        })
        .finally(close);
      options.keepAlive(work);
    },
    cancel() {
      clearInterval(timer);
    },
  });
}

async function follow(options: StreamOptions, emit: (event: StreamEvent) => void): Promise<void> {
  const { userId, runId, deadline, signal } = options;
  let seen = "";
  for (;;) {
    const lease = await acquireLease(userId, runId);
    if (lease) return executeRun({ runId, lease, emit, deadline });

    const run = await getRun(userId, runId);
    const state = await fingerprint(run);
    if (state !== seen) {
      seen = state;
      emit({ type: "snapshot", run: await runView(run) });
    }
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) return emit({ type: "end", status: run.status, reconnect: false });
    // Someone who only watches has nothing to finish, so this ends as soon as they leave.
    if (signal.aborted) return;
    if (deadline && deadline.getTime() - Date.now() < 10_000) return emit({ type: "end", status: run.status, reconnect: true });
    await sleep(POLL_MS, undefined, { signal }).catch(() => undefined);
  }
}

/** Changes whenever there is something new to show. */
async function fingerprint(run: RunRow): Promise<string> {
  const db = await getDb();
  const [last] = await db.select({ id: max(runEvents.id) }).from(runEvents).where(eq(runEvents.runId, run.id));
  return [run.status, run.draft.length, run.modelCallCount, run.toolCallCount, run.sources.length, last?.id ?? 0].join(":");
}
