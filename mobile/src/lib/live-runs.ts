import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { applyEvent, takeLines, type LiveRun } from "@shared/run-state";
import { ACTIVE_RUN_STATUSES, type RunView, type StreamEvent } from "@shared/types";
import { ApiFailure, request } from "./api";

/** Follows running tasks. The connection belongs to the app, not to a screen. */

const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
/** The server sends a sign of life every 15 seconds. Longer silence means the connection is dead. */
const SILENCE_MS = 45_000;
/** Text can arrive many times per second. A phone does not need to redraw that often. */
const REDRAW_MS = 90;

type End = Extract<StreamEvent, { type: "end" }>;

const states = new Map<string, LiveRun>();
const streams = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const endings = new Set<(runId: string) => void>();
/** Ends whatever the connections are waiting for, so that they start again right away. */
const wakes = new Set<() => void>();
let redraw: ReturnType<typeof setTimeout> | null = null;

// Android cuts connections of apps in the background. Coming back should not wait for a timeout.
AppState.addEventListener("change", (state) => {
  if (state === "active") for (const wake of [...wakes]) wake();
});

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wakes.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    wakes.add(done);
  });
}

function announce(): void {
  redraw ??= setTimeout(() => {
    redraw = null;
    for (const listener of listeners) listener();
  }, REDRAW_MS);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const isActive = (run: Pick<RunView, "status">): boolean => ACTIVE_RUN_STATUSES.includes(run.status);

/** Uses a run loaded from the server unless a live connection already knows more. */
export function seedRun(run: RunView): void {
  if (streams.has(run.id)) return;
  states.set(run.id, { run, message: states.get(run.id)?.message ?? null });
  announce();
  if (isActive(run)) followRun(run.id);
}

export function followRun(runId: string): void {
  if (streams.has(runId)) return;
  const controller = new AbortController();
  streams.set(runId, controller);
  void follow(runId, controller.signal).finally(() => {
    if (streams.get(runId) === controller) streams.delete(runId);
    if (controller.signal.aborted) return;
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
      if (signal.aborted || (error instanceof ApiFailure && [401, 403, 404].includes(error.status))) return;
      failures += 1;
    }
    await pause(failures ? RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]! : 250);
  }
}

async function readStream(runId: string, outer: AbortSignal, onData: () => void): Promise<End | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  outer.addEventListener("abort", abort);
  wakes.add(abort);
  let silence = setTimeout(abort, SILENCE_MS);
  try {
    const response = await request(`/api/runs/${runId}/stream`, { method: "POST", signal: controller.signal, headers: { Accept: "text/event-stream" } });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let rest = "";
    let end: End | null = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return end;
      clearTimeout(silence);
      silence = setTimeout(abort, SILENCE_MS);
      onData();
      rest = takeLines(rest + decoder.decode(value, { stream: true }), (line) => {
        const event = JSON.parse(line) as StreamEvent;
        if (event.type === "end") end = event;
        const next = applyEvent(states.get(runId) ?? null, event);
        if (next && !outer.aborted) states.set(runId, next);
      });
      announce();
    }
  } finally {
    clearTimeout(silence);
    wakes.delete(abort);
    outer.removeEventListener("abort", abort);
    controller.abort();
  }
}

export function forgetRuns(): void {
  for (const controller of streams.values()) controller.abort();
  streams.clear();
  states.clear();
  announce();
}

export function useLiveRun(runId: string | null | undefined): LiveRun | null {
  const read = () => (runId ? (states.get(runId) ?? null) : null);
  return useSyncExternalStore(subscribe, read, read);
}

/** Calls back whenever a run stops reporting: finished, paused, or waiting for the user. */
export function useRunEnd(callback: (runId: string) => void): void {
  useEffect(() => {
    endings.add(callback);
    return () => void endings.delete(callback);
  }, [callback]);
}
