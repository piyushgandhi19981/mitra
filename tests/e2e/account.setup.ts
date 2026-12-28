import { expect, test } from "@playwright/test";
import { problemsOf } from "./script";

test("create the first account", async ({ page, context }) => {
  const problems = problemsOf(page);
  await page.goto("/");
  await page.waitForURL("**/signup");
  await page.getByLabel("Your name").fill("Asha");
  await page.getByLabel("Email").fill("asha@example.com");
  await page.getByLabel("Password").fill("river lamp orchid 42");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("recovery-code")).toBeVisible();
  await page.getByRole("button", { name: "I saved it, open Mitra" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  // The session is out of reach for scripts on the page.
  expect((await context.cookies()).map((cookie) => cookie.name)).toContain("mitra_session");
  expect(await page.evaluate(() => document.cookie)).not.toContain("mitra_session");
  expect(problems).toEqual([]);
  await context.storageState({ path: "test-results/signed-in.json" });
});
