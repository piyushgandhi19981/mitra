import type { MessageView, RunView, StreamEvent } from "./types";

/** Applies one line of the live stream. Used by the web app and the mobile app. */

export interface LiveRun {
  run: RunView;
  /** The finished answer, once it exists. */
  message: MessageView | null;
}

function put<T extends { id: string | number }>(list: T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  return index < 0 ? [...list, item] : list.map((entry, position) => (position === index ? item : entry));
}

export function applyEvent(state: LiveRun | null, event: StreamEvent): LiveRun | null {
  if (event.type === "snapshot") return { run: event.run, message: state?.message ?? null };
  if (!state) return state;
  const { run } = state;
  const next = (patch: Partial<RunView>): LiveRun => ({ ...state, run: { ...run, ...patch } });
  switch (event.type) {
    case "run":
      return next(event.run);
    case "steps":
      return next({ steps: event.steps });
    case "tool":
      return next({ tools: put(run.tools, event.tool) });
    case "approval":
      return next({ approvals: put(run.approvals, event.approval) });
    case "file":
      return next({ files: put(run.files, event.file) });
    case "sources":
      return next({ sources: event.sources });
    case "event":
      return next({ events: put(run.events, event.event) });
    case "delta":
      return next({ draft: run.draft + event.text });
    case "draft":
      return next({ draft: event.text });
    case "message":
      return { ...state, message: event.message };
    case "end":
      return next({ status: event.status });
  }
}

/** Splits a growing text into complete lines. Returns the unfinished rest. */
export function takeLines(buffer: string, onLine: (line: string) => void): string {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  for (const line of lines) if (line.trim()) onLine(line);
  return rest;
}
