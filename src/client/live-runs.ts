"use client";

import { useSyncExternalStore } from "react";
import { applyEvent, takeLines, type LiveRun } from "@/shared/run-state";
import { ACTIVE_RUN_STATUSES, type RunView, type StreamEvent } from "@/shared/types";
import { ApiFailure, request } from "./api";

/**
 * Follows running tasks. The connection belongs to the app, not to a page, so a task keeps
 * reporting while the user looks at something else.
 */

const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

const states = new Map<string, LiveRun>();
const streams = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const endings = new Set<(runId: string) => void>();
let scheduled = false;

/** Text can arrive many times per second. One screen update per frame is enough. */
function announce(): void {
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    for (const listener of listeners) listener();
  };
  if (document.hidden) setTimeout(run, 200);
  else requestAnimationFrame(run);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function apply(runId: string, event: StreamEvent): void {
  const next = applyEvent(states.get(runId) ?? null, event);
  if (next) states.set(runId, next);
  announce();
}

/** Uses a run loaded with the page unless a live connection already knows more. */
export function seedRun(run: RunView): void {
  if (streams.has(run.id)) return;
  states.set(run.id, { run, message: states.get(run.id)?.message ?? null });
  announce();
  if (ACTIVE_RUN_STATUSES.includes(run.status)) followRun(run.id);
}

export function followRun(runId: string): void {
  if (streams.has(runId)) return;
  const controller = new AbortController();
  streams.set(runId, controller);
  void follow(runId, controller.signal).finally(() => {
    streams.delete(runId);
    for (const ending of endings) ending(runId);
    announce();
  });
}

async function follow(runId: string, signal: AbortSignal): Promise<void> {
  for (let failures = 0; !signal.aborted; ) {
    try {
      const end = await readStream(runId, signal, () => {
        failures = 0;
      });
      if (end && !end.reconnect) return;
      // The hosting limits how long one request may run. The task goes on in the next one.
      if (!end) failures += 1;
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiFailure && [401, 403, 404].includes(error.status)) return;
      failures += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, failures ? RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] : 250));
  }
}

async function readStream(runId: string, signal: AbortSignal, onData: () => void): Promise<Extract<StreamEvent, { type: "end" }> | null> {
  const response = await request(`/api/runs/${runId}/stream`, { method: "POST", signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  let end: Extract<StreamEvent, { type: "end" }> | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return end;
    onData();
    rest = takeLines(rest + value, (line) => {
      const event = JSON.parse(line) as StreamEvent;
      if (event.type === "end") end = event;
      apply(runId, event);
    });
  }
}

export const forgetRuns = (): void => {
  for (const controller of streams.values()) controller.abort();
  states.clear();
};

export function useLiveRun(runId: string | null | undefined): LiveRun | null {
  return useSyncExternalStore(subscribe, () => (runId ? (states.get(runId) ?? null) : null), () => null);
}

/** Calls back whenever a run stops reporting: finished, paused, or waiting for the user. */
export function onRunEnd(callback: (runId: string) => void): () => void {
  endings.add(callback);
  return () => void endings.delete(callback);
}
