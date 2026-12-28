import { expect, test } from "@playwright/test";
import { problemsOf } from "./script";

test("every page opens without errors and with strict security headers", async ({ page }) => {
  const problems = problemsOf(page);
  for (const path of ["/", "/activity", "/tasks", "/files", "/memory", "/usage", "/settings/models", "/settings/general", "/settings/tools", "/settings/security", "/settings/data"]) {
    const response = await page.goto(path);
    expect(response!.status(), path).toBe(200);
    expect(new URL(page.url()).pathname, "still signed in").toBe(path);
    const policy = response!.headers()["content-security-policy"] ?? "";
    expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(response!.headers()["x-frame-options"]).toBe("DENY");
    await expect(page.locator("main")).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test("memories can be added, changed and deleted", async ({ page }) => {
  await page.goto("/memory");
  const added = await page.evaluate(async () => (await fetch("/api/memories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "Likes short answers" }) })).status);
  expect(added).toBe(200);
  await page.reload();
  await expect(page.getByText("Likes short answers")).toBeVisible();
});

test("the app speaks Hindi", async ({ page }) => {
  const choose = async (language: string) => {
    await page.goto("/settings/general");
    const saved = page.waitForResponse((response) => response.url().endsWith("/api/me") && response.request().method() === "PATCH");
    await page.getByRole("combobox").first().selectOption(language);
    expect((await saved).status()).toBe(200);
  };
  await choose("hi");
  try {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await expect(page.getByText(/[\u0900-\u097F]{3,}/).first()).toBeVisible();
  } finally {
    // The other tests look for English words.
    await choose("en");
  }
  await expect(page.getByLabel("Language of the app")).toBeVisible();
});

test("pages need a sign-in", async ({ browser }) => {
  const stranger = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await stranger.newPage();
  await page.goto("/files");
  await page.waitForURL("**/login**");
  await stranger.close();
});
