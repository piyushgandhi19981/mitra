import { expect, test } from "@playwright/test";
import { aiSays, noSidewaysScrolling, send } from "./script";

test("on a phone, nothing is deleted without permission", async ({ page }) => {
  await aiSays(
    { tools: [{ name: "create_tasks", arguments: { tasks: [{ title: "Call the bank", due: "2027-01-05T18:00" }] } }] },
    { tools: [{ name: "list_tasks", arguments: {} }] },
    { tools: [{ name: "delete_task", arguments: { task_id: "{{last task id}}" } }] },
    { text: "I left the task on your list." },
  );
  await page.goto("/");
  await noSidewaysScrolling(page);
  await send(page, "Add a task to call the bank and then delete it");
  await page.getByRole("button", { name: "Don't allow" }).click();
  await expect(page.getByText("I left the task on your list.")).toBeVisible();
  await noSidewaysScrolling(page);

  await page.goto("/tasks");
  await expect(page.getByRole("button", { name: /^Call the bank/ })).toBeVisible();
  await noSidewaysScrolling(page);
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("link", { name: "Files" })).toBeVisible();
  await page.getByRole("button", { name: "Asha" }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
});
