import { type Browser, expect, type Page, test } from "@playwright/test";
import { problemsOf } from "./script";

/** Several people use the same Mitra, each with an account of their own. */

const PASSWORD = "quiet mango bridge 58";

async function stranger(browser: Browser): Promise<Page> {
  return (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
}

async function signUp(page: Page, name: string): Promise<string> {
  await page.goto("/login");
  await page.getByRole("link", { name: "Create account" }).click();
  await page.waitForURL("**/signup");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await expect(page.getByLabel("Setup code")).toHaveCount(0);
  await page.getByRole("button", { name: "Create account" }).click();
  const code = await page.getByTestId("recovery-code").innerText();
  await page.getByRole("button", { name: "I saved it, open Mitra" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  return code;
}

test("someone new signs up, signs out and gets back in with the recovery code", async ({ browser }) => {
  const page = await stranger(browser);
  const problems = problemsOf(page);
  const code = await signUp(page, "Kabir");
  expect(code).toMatch(/^([0-9a-z]{4}-){3}[0-9a-z]{4}$/);
  await expect(page.getByText("Your chats will appear here.")).toBeVisible();

  await page.getByRole("button", { name: "Kabir" }).click();
  await expect(page.getByText("kabir@example.com")).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await page.goto("/files");
  await page.waitForURL("**/login**");

  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.waitForURL("**/reset");
  await page.getByLabel("Email").fill("kabir@example.com");
  await page.getByLabel("New password").fill("silver kettle window 31");
  await page.getByLabel("Recovery code").fill(code.toUpperCase());
  await page.getByRole("button", { name: "Set new password" }).click();
  expect(await page.getByTestId("recovery-code").innerText()).not.toBe(code);
  await page.getByRole("button", { name: "I saved it, sign in" }).click();
  await page.waitForURL("**/login");
  await page.getByLabel("Email").fill("kabir@example.com");
  await page.getByLabel("Password").fill("silver kettle window 31");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  expect(problems).toEqual([]);
  await page.context().close();
});

test("passwords never end up in the address, even before the page is ready", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill("kabir@example.com");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(500);
  expect(page.url()).not.toContain("password");
  await context.close();
});

test("every menu opens and leads somewhere", async ({ page }) => {
  const problems = problemsOf(page);
  const open = async (name: string | RegExp) => {
    await page.goto("/");
    await page.getByRole("button", { name }).click();
  };
  await open("Asha");
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.waitForURL("**/settings/models");
  await open("Asha");
  await page.getByRole("menuitem", { name: "Usage" }).click();
  await page.waitForURL("**/usage");
  await open("Choose the AI model");
  await expect(page.getByRole("menuitem", { name: /^Best free model/ })).toBeVisible();
  await page.getByRole("menuitem", { name: "Manage AI models" }).click();
  await page.waitForURL("**/settings/models");
  await open("Choose how Mitra works");
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(problems).toEqual([]);
});
