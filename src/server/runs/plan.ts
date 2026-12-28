import { z } from "zod";
import { TOOL_GROUP_NAMES, TOOL_GROUPS } from "../tools/types";

/** The two tools with which the model steers its own work. The engine handles them itself. */

const line = (max: number) => z.string().trim().min(1).transform((value) => value.replace(/\s+/g, " ").slice(0, max));
const lines = (count: number) => z.array(line(300)).default([]).transform((list) => list.slice(0, count));

export const planInput = z.object({
  objective: line(400).describe("What the user wants to achieve, in one sentence, in the user's language"),
  assumptions: lines(5).describe("Decisions you made because the user did not say"),
  deliverables: lines(5).describe("What the user will receive, e.g. 'Word report', 'Excel sheet', 'Short answer'"),
  steps: z
    .array(z.object({ title: line(120), detail: z.string().default("").transform((value) => value.replace(/\s+/g, " ").trim().slice(0, 400)) }))
    .min(1)
    .transform((steps) => steps.slice(0, 7))
    .describe("2 to 6 concrete steps in order. The last one produces the deliverable."),
  tool_groups: z
    .array(z.string())
    .default([])
    .transform((groups) => TOOL_GROUP_NAMES.filter((name) => groups.includes(name)))
    .describe(`Kinds of tools the steps need: ${Object.entries(TOOL_GROUPS).map(([name, use]) => `${name} (${use})`).join("; ")}`),
});

export const stepInput = z.object({
  findings: z.string().trim().default("").transform((value) => value.slice(0, 2_500)).describe("The key facts, numbers and source numbers from this step. You will need them later."),
  outcome: z.enum(["done", "skipped"]).catch("done").default("done"),
});

export type Plan = z.output<typeof planInput>;

export const PLAN_TOOL = "create_plan";
export const STEP_TOOL = "complete_step";

export const PLAN_DESCRIPTIONS = {
  [PLAN_TOOL]: "Start a multi-step task: record what you understood and the steps you will take. Use it before any other tool when the request needs research, several steps or a file.",
  [STEP_TOOL]: "Mark the active step as finished and save its findings. The next step becomes active.",
} as const;
