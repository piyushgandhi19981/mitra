import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { messages, runs, toolCalls } from "../db/schema";
import type { UrlOrigin } from "./types";

/**
 * Mitra may open an address without asking only if it already appeared somewhere legitimate.
 * This stops a manipulated model from sending private data away inside a made-up address.
 */

/** Large reference sites that cannot be used to collect data for a stranger. */
const REFERENCE_SITES = ["wikipedia.org", "wikivoyage.org", "wikimedia.org", "wikidata.org", "developer.mozilla.org", "docs.python.org", "arxiv.org", "who.int", "gov.in", "nic.in"];

export function normalizeUrl(input: string): string | null {
  try {
    const url = new URL(input);
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** Addresses written in ordinary text, without trailing punctuation. */
export function urlsIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s<>"'`]+/g)].map(([match]) => match.replace(/[),.;:!?\]}]+$/, ""));
}

interface Scope {
  userId: string;
  conversationId: string;
  calls: Array<{ name: string; urls: string[] }>;
}

export async function urlOrigin(input: string, scope: Scope): Promise<UrlOrigin> {
  const wanted = normalizeUrl(input);
  if (!wanted) return null;
  const { hostname, search } = new URL(wanted);
  if (!search && REFERENCE_SITES.some((site) => hostname === site || hostname.endsWith(`.${site}`))) return "seen";
  const matches = (urls: string[]) => urls.some((url) => normalizeUrl(url) === wanted);
  const here = scope.calls.filter((call) => matches(call.urls));
  if (here.length) return here.some((call) => call.name === "web_search") ? "search" : "seen";

  const db = await getDb();
  const [typed, seen] = await Promise.all([
    // Only what the user wrote counts here. An answer could repeat an address a web page asked for.
    db.select({ content: messages.content }).from(messages).where(and(eq(messages.conversationId, scope.conversationId), eq(messages.userId, scope.userId), eq(messages.role, "user"))),
    db.select({ urls: toolCalls.urls }).from(toolCalls).innerJoin(runs, eq(runs.id, toolCalls.runId)).where(and(eq(runs.conversationId, scope.conversationId), eq(toolCalls.userId, scope.userId))),
  ]);
  return typed.some((message) => matches(urlsIn(message.content))) || seen.some((call) => matches(call.urls)) ? "seen" : null;
}
