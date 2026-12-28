import { expect, test } from "@playwright/test";
import { aiSays, plan, send, stepDone } from "./script";

/** An account with a bit of everything, so that the click test sees the app the way it looks after weeks of use. */
test("fill an account", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Meera");
  await page.getByLabel("Email").fill("meera@example.com");
  await page.getByLabel("Password").fill("green paper lantern 64");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "I saved it, open Mitra" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  const chats: string[] = [];
  const ask = async (message: string) => {
    await page.goto("/");
    await send(page, message);
    chats.push(new URL(page.url()).pathname);
  };

  // Finished, with files of every kind, tasks and a suggested memory.
  await aiSays(
    plan("Create the files", "Set the reminders"),
    { tools: [
      { name: "create_document", arguments: { title: "Plan", format: "docx", markdown: "## Day 1\n\nArrive in Jaipur and visit Hawa Mahal.\n\n| Time | Place |\n|---|---|\n| 10:00 | Hawa Mahal |" } },
      { name: "create_document", arguments: { title: "Plan print", format: "pdf", markdown: "## Day 1\n\nArrive in Jaipur and visit Hawa Mahal in the morning." } },
      { name: "create_presentation", arguments: { title: "Slides", slides: [{ title: "Day 1", bullets: ["Hawa Mahal", "City Palace"] }] } },
      { name: "create_spreadsheet", arguments: { title: "Budget", sheets: [{ name: "Costs", columns: [{ header: "Item" }, { header: "Price", kind: "currency", total: "sum" }], rows: [["Hotel", 4000], ["Food", 2000]] }] } },
      { name: "create_document", arguments: { title: "Notes", format: "md", markdown: "# Notes\n\nBring water and a hat for the afternoon." } },
    ] },
    { tools: [
      stepDone("Files are ready"),
      { name: "create_tasks", arguments: { tasks: [{ title: "Book the train", due: "2026-01-05T18:00", priority: "high" }, { title: "Pack", due: "2031-01-05T18:00" }, { title: "Someday" }] } },
      { name: "suggest_memory", arguments: { content: "Prefers window seats" } },
      { name: "read_webpage", arguments: { url: "not an address" } },
    ] },
    { text: "Everything is **ready**.\n\n1. Open the plan\n2. Pack\n\n```js\nconsole.log('hello');\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[Link](https://example.com)" },
  );
  await ask("Plan a trip to Jaipur with a document, slides and a budget, and remind me");
  await expect(page.getByText("Open the plan")).toBeVisible({ timeout: 60_000 });

  // Waiting for permission.
  await aiSays({ tools: [{ name: "list_tasks", arguments: {} }] }, { tools: [{ name: "delete_task", arguments: { task_id: "{{last task id}}" } }] }, { text: "Done." });
  await ask("Delete my last task");
  await expect(page.getByRole("button", { name: "Don't allow" })).toBeVisible({ timeout: 30_000 });

  // Paused in the middle.
  await aiSays(plan("First", "Second"), { delay: 20_000, text: "Later" });
  await ask("Research a long topic and write a report about it");
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();

  // Stopped by a problem.
  await aiSays(...Array.from({ length: 12 }, () => ({ status: 400, error: "broken model" })));
  await ask("Say hello to me");
  await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible({ timeout: 40_000 });

  for (const content of ["Likes short answers", "Lives in Pune"]) await page.evaluate((body) => fetch("/api/memories", { method: "POST", headers: { "Content-Type": "application/json" }, body }), JSON.stringify({ content }));
  await page.context().storageState({ path: "test-results/filled.json" });
  await page.evaluate((value) => localStorage.setItem("chats", value), chats.join());
  await page.context().storageState({ path: "test-results/filled.json" });
});
