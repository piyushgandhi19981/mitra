import "server-only";
import { jsonSchema, tool as aiTool, type ToolSet } from "ai";
import { z } from "zod";
import { connectedTools } from "../mcp/service";
import { codeTools } from "./code";
import { dataTools } from "./data";
import { documentTools } from "./documents";
import { fileTools } from "./files";
import { githubTools } from "./github";
import { memoryTools } from "./memory";
import { taskTools } from "./tasks";
import { travelTools } from "./travel";
import type { ToolDefinition, ToolGroup } from "./types";
import { webTools } from "./web";

/**
 * Every tool Mitra has. To add one: write a file that exports a list of `defineTool({...})` and
 * include it here. Validation, approvals, time limits, retries and logging come for free.
 */
export const BUILT_IN_TOOLS: ToolDefinition[] = [
  ...webTools,
  ...documentTools,
  ...dataTools,
  ...fileTools,
  ...githubTools,
  ...codeTools,
  ...taskTools,
  ...memoryTools,
  ...travelTools,
];

/** Built-in tools plus those of the user's own MCP servers. */
export async function allTools(userId: string): Promise<Map<string, ToolDefinition>> {
  const connected = await connectedTools(userId);
  return new Map([...BUILT_IN_TOOLS, ...connected].map((tool) => [tool.name, tool]));
}

export function toolsInGroups(tools: Map<string, ToolDefinition>, groups: ToolGroup[]): ToolDefinition[] {
  return [...tools.values()].filter((tool) => groups.includes(tool.group));
}

export function describeForModel(tools: Array<Pick<ToolDefinition, "name" | "description" | "input" | "schema">>): ToolSet {
  return Object.fromEntries(tools.map((tool) => [tool.name, aiTool({ description: tool.description, inputSchema: jsonSchema(tool.schema ?? schemaOf(tool.input)) })]));
}

const schemaCache = new WeakMap<z.ZodType, Record<string, unknown>>();

/** JSON Schema without the parts that only confuse smaller models or their servers. */
function schemaOf(input: z.ZodType): Record<string, unknown> {
  let schema = schemaCache.get(input);
  if (!schema) {
    schema = simplify(z.toJSONSchema(input, { io: "input", target: "draft-7", unrepresentable: "any" })) as Record<string, unknown>;
    schemaCache.set(input, schema);
  }
  return schema;
}

const NOISE = new Set(["$schema", "additionalProperties", "minLength", "maxLength", "pattern", "format", "exclusiveMinimum", "default"]);

function simplify(node: unknown, isPropertyMap = false): unknown {
  if (Array.isArray(node)) return node.map((item) => simplify(item));
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).flatMap(([key, value]) => {
      if (!isPropertyMap && (NOISE.has(key) || (key === "maximum" && Number(value) > 1e9) || (key === "minimum" && Number(value) < -1e9))) return [];
      return [[key, simplify(value, key === "properties" && !isPropertyMap)]];
    }),
  );
}
