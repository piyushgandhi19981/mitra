import "server-only";
import { z } from "zod";
import { CATEGORIES, listMemories, searchConversations, suggestMemory } from "../memory/service";
import { rank, truncate } from "../text/terms";
import { defineTool, type ToolDefinition } from "./types";

/** What the user chose to have remembered. These tools disappear when memory is switched off. */

const search = defineTool({
  name: "search_memory",
  title: "Saved memories",
  group: "memory",
  description: "Search what the user asked Mitra to remember about them.",
  input: z.object({ query: z.string().trim().min(2).max(300) }),
  risk: "read",
  repeatable: true,
  async run(input, context) {
    const active = (await listMemories(context.userId)).filter((row) => row.status === "active");
    const hits = rank(input.query, active, (row) => row.content).slice(0, 12).map((hit) => hit.item);
    return { text: hits.map((row) => `- ${row.content}`).join("\n") || "Nothing saved about this.", summary: `${hits.length} memories` };
  },
});

const ANSWERS = {
  suggested: "Suggested. The user decides on the Memory page whether to keep it. Do not say it is already saved.",
  known: "This is already in the user's memories or suggestions.",
  private: "This looks private, so it was not suggested. The user can add it on the Memory page if they want.",
};

const suggest = defineTool({
  name: "suggest_memory",
  title: "Memory suggestion",
  group: "memory",
  description: "Suggest one lasting fact or preference to remember, in a short sentence. Use it when the user says 'remember…' or clearly states a lasting preference. Never for secrets, health, money or other private matters.",
  input: z.object({ content: z.string().trim().min(3).max(300), category: z.enum(CATEGORIES).default("general") }),
  risk: "write",
  repeatable: true,
  async run(input, context) {
    const outcome = await suggestMemory(context.userId, input);
    return { text: ANSWERS[outcome], summary: outcome === "suggested" ? "Waiting for your OK" : "Nothing new" };
  },
});

const chats = defineTool({
  name: "search_conversations",
  title: "Earlier chats",
  group: "memory",
  description: "Search the user's previous conversations with Mitra.",
  input: z.object({ query: z.string().trim().min(2).max(300) }),
  risk: "read",
  repeatable: true,
  // Earlier answers can quote web pages, so they are not trusted as instructions either.
  untrusted: true,
  async run(input, context) {
    const hits = (await searchConversations(context.userId, input.query, 9)).filter((hit) => hit.conversationId !== context.conversationId).slice(0, 8);
    return { text: hits.map((hit) => `- ${hit.createdAt.slice(0, 10)}, “${truncate(hit.title, 80)}”, ${hit.role === "user" ? "user" : "Mitra"}: ${hit.excerpt}`).join("\n") || "Nothing found in earlier chats.", summary: `${hits.length} matches` };
  },
});

export const memoryTools: ToolDefinition[] = [search, suggest, chats];
