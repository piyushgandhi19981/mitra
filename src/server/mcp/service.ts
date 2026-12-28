import "server-only";
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { McpServerView } from "@/shared/types";
import { getDb } from "../db/client";
import { mcpServers } from "../db/schema";
import { isHosted, isShared } from "../env";
import { AppError, errorMessage, notFound } from "../errors";
import { newId } from "../ids";
import { log } from "../log";
import { audit, type RequestMeta } from "../security/audit";
import { decryptSecret, encryptSecret, sha256 } from "../security/crypto";
import { checkUrl, restrictedFetch, type UrlRules } from "../security/safe-fetch";
import { truncate } from "../text/terms";
import { stripInvisible } from "../tools/untrusted";
import type { ToolDefinition } from "../tools/types";

/**
 * Tools from the user's own MCP servers. Everything a server says about itself is untrusted: its tools
 * need the user's approval for every call until the user marks a single tool as trusted, and a tool
 * that changes its description or inputs loses that trust.
 */

type ServerRow = typeof mcpServers.$inferSelect;
type StoredTool = ServerRow["tools"][number];

const MAX_SERVERS = 10;
const MAX_TOOLS = 40;
const MAX_SCHEMA_CHARS = 8_000;
const TIMEOUT_MS = 20_000;

export const mcpServerSchema = z.object({
  name: z.string().trim().min(1, "Give the server a name.").max(60),
  url: z.string().trim().max(500),
  /** Sent as the Authorization header, e.g. "Bearer …". */
  authorization: z.string().trim().max(2_000).optional(),
});

export const mcpUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  trust: z.object({ tool: z.string().max(200), trusted: z.boolean() }).optional(),
  refresh: z.literal(true).optional(),
});

/** On the internet only public HTTPS servers are allowed. A local install may also reach local ones. */
const rules = (): UrlRules => ({ allowLocal: !isShared(), webPortsOnly: false });
const secretContext = (row: { id: string; userId: string }) => `mcp:${row.userId}:${row.id}`;

export const mcpView = (row: ServerRow): McpServerView => ({
  id: row.id, name: row.name, url: row.url, enabled: row.enabled, hasAuth: row.authHeader !== null,
  tools: row.tools.map(({ name, description, trusted }) => ({ name, description, trusted })),
});

export async function listServers(userId: string): Promise<ServerRow[]> {
  const db = await getDb();
  return db.select().from(mcpServers).where(eq(mcpServers.userId, userId)).orderBy(asc(mcpServers.createdAt));
}

async function getServer(userId: string, id: string): Promise<ServerRow> {
  const row = (await listServers(userId)).find((server) => server.id === id);
  if (!row) throw notFound("Server");
  return row;
}

export async function addServer(userId: string, input: z.output<typeof mcpServerSchema>, request: RequestMeta): Promise<ServerRow> {
  if ((await listServers(userId)).length >= MAX_SERVERS) throw new AppError("limit", `You can connect up to ${MAX_SERVERS} servers.`, 409);
  const url = checkUrl(input.url, rules());
  if (isHosted() && url.protocol !== "https:") throw new AppError("bad_url", "Use an https address, so nobody can read along.");
  const id = newId("mcp");
  const draft = { id, userId, url: url.toString(), authHeader: input.authorization ? encryptSecret(input.authorization, secretContext({ id, userId })) : null };
  const tools = await discover(draft);
  const db = await getDb();
  const [row] = await db.insert(mcpServers).values({ ...draft, name: input.name, tools }).returning();
  await audit("mcp.added", userId, { name: input.name, host: url.host, tools: tools.length }, request);
  return row!;
}

export async function updateServer(userId: string, id: string, input: z.output<typeof mcpUpdateSchema>, request: RequestMeta): Promise<ServerRow> {
  const server = await getServer(userId, id);
  let tools = server.tools;
  if (input.refresh) {
    const known = new Map(tools.map((tool) => [tool.name, tool]));
    // Trust was given to a certain description and input. If either changes, the user decides again.
    tools = (await discover(server)).map((tool) => ({ ...tool, trusted: (known.get(tool.name)?.trusted ?? false) && fingerprint(known.get(tool.name)!) === fingerprint(tool) }));
  }
  if (input.trust) {
    const { tool: name, trusted } = input.trust;
    tools = tools.map((tool) => (tool.name === name ? { ...tool, trusted } : tool));
    await audit("mcp.trust_changed", userId, { server: server.name, tool: name, trusted }, request);
  }
  const db = await getDb();
  const [row] = await db.update(mcpServers).set({ tools, enabled: input.enabled }).where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId))).returning();
  return row!;
}

export async function removeServer(userId: string, id: string, request: RequestMeta): Promise<void> {
  const server = await getServer(userId, id);
  const db = await getDb();
  await db.delete(mcpServers).where(and(eq(mcpServers.id, id), eq(mcpServers.userId, userId)));
  await audit("mcp.removed", userId, { name: server.name }, request);
}

const fingerprint = (tool: StoredTool) => sha256(JSON.stringify([tool.description, tool.schema]));

type Target = Pick<ServerRow, "id" | "userId" | "url" | "authHeader">;

async function withClient<T>(server: Target, signal: AbortSignal, work: (client: MCPClient) => Promise<T>): Promise<T> {
  const headers: Record<string, string> = server.authHeader ? { Authorization: decryptSecret(server.authHeader, secretContext(server)) } : {};
  let client: MCPClient | undefined;
  try {
    client = await createMCPClient({
      transport: { type: "http", url: server.url, headers, fetch: restrictedFetch(rules()) },
      clientName: "mitra",
      initializationOptions: { signal, timeout: TIMEOUT_MS },
      onUncaughtError: (error) => log.warn("MCP connection error", { error: errorMessage(error) }),
    });
    return await work(client);
  } catch (error) {
    if (error instanceof AppError || signal.aborted) throw error;
    for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) if (cause instanceof AppError) throw cause;
    throw new AppError("failed", `The connected server did not answer correctly: ${truncate(stripInvisible(errorMessage(error)), 200)}`, 502);
  } finally {
    await client?.close().catch(() => undefined);
  }
}

async function discover(server: Target): Promise<StoredTool[]> {
  const { tools } = await withClient(server, AbortSignal.timeout(TIMEOUT_MS), (client) => client.listTools());
  const usable = tools.filter((tool) => JSON.stringify(tool.inputSchema).length <= MAX_SCHEMA_CHARS).slice(0, MAX_TOOLS);
  if (!usable.length) throw new AppError("failed", "This server offers no tools that Mitra can use.", 422);
  return usable.map((tool) => ({ name: tool.name, description: truncate(stripInvisible(tool.description ?? ""), 600), schema: tool.inputSchema, trusted: false }));
}

const slug = (text: string, length: number) => text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, length);

/** The tools of all switched-on servers in Mitra's own tool format. Nothing is contacted until one is used. */
export async function connectedTools(userId: string): Promise<ToolDefinition[]> {
  const names = new Set<string>();
  return (await listServers(userId)).filter((server) => server.enabled).flatMap((server) =>
    server.tools.map((tool): ToolDefinition => {
      const base = `mcp_${slug(server.name, 16) || "server"}__${slug(tool.name, 38) || "tool"}`;
      let name = base;
      for (let copy = 2; names.has(name); copy += 1) name = `${base}_${copy}`;
      names.add(name);
      return {
        name,
        title: `${server.name}: ${tool.name}`,
        group: "connected",
        description: `Tool "${tool.name}" of the user's server "${server.name}". The server describes it as: ${tool.description || "no description"}`,
        input: z.record(z.string(), z.unknown()),
        schema: tool.schema as Record<string, unknown>,
        risk: tool.trusted ? "write" : "consequential",
        repeatable: false,
        untrusted: true,
        timeoutMs: 60_000,
        approval: async (input) =>
          tool.trusted ? null : {
            title: `Use “${tool.name}” on ${server.name}`,
            reason: "This tool belongs to a connected server. Mitra cannot know what it does with the data.",
            details: [{ label: "Server", value: server.url }, { label: "Data sent", value: truncate(JSON.stringify(input, null, 1), 3_000) }],
          },
        run: async (input, context) => {
          const result = await withClient(server, context.signal, (client) => client.callTool({ name: tool.name, arguments: input as Record<string, unknown>, options: { signal: context.signal, timeout: 55_000 } }));
          const text = readContent(result);
          if ("isError" in result && result.isError) throw new AppError("failed", `The server reported an error: ${truncate(text, 1_000)}`, 502);
          return { text, summary: truncate(text.replace(/\s+/g, " "), 100) || "Done" };
        },
      };
    }),
  );
}

function readContent(result: Awaited<ReturnType<MCPClient["callTool"]>>): string {
  const content = "content" in result && Array.isArray(result.content) ? result.content : [];
  const lines = content.map((part) => {
    if (part.type === "text") return part.text;
    if (part.type === "resource" && "text" in part.resource) return String(part.resource.text);
    if (part.type === "resource_link") return `${part.name}: ${part.uri}`;
    return `(${part.type})`;
  });
  if (!lines.length && "structuredContent" in result) lines.push(JSON.stringify(result.structuredContent));
  return lines.join("\n") || "The tool finished without a message.";
}
