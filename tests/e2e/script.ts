import { expect, type Page } from "@playwright/test";

interface Turn {
  text?: string;
  tools?: Array<{ name: string; arguments: Record<string, unknown> }>;
  delay?: number;
  pace?: number;
  status?: number;
  error?: string;
}

/** Decides what the AI will say next. */
export async function aiSays(...turns: Turn[]): Promise<void> {
  await fetch("http://127.0.0.1:11998/script", { method: "POST", body: JSON.stringify({ reset: true, turns }) });
}

export const plan = (...steps: string[]): Turn => ({
  delay: 500,
  tools: [{ name: "create_plan", arguments: { objective: "Finish the test task", tool_groups: ["data", "files", "tasks", "documents"], steps: steps.map((title) => ({ title })) } }],
});
export const stepDone = (findings: string) => ({ name: "complete_step", arguments: { findings } });

export async function send(page: Page, message: string): Promise<void> {
  await page.getByRole("textbox").first().fill(message);
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForURL("**/c/**");
}

/** Collects everything the browser complains about, including blocked scripts. */
export function problemsOf(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => ["error", "warning"].includes(message.type()) && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  return problems;
}

export const noSidewaysScrolling = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
