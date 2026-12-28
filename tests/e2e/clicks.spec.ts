import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Clicks everything on every page, also inside the menus and dialogs that open, and looks for
 * crashes. Deleting and signing out are answered with an error, so the account survives and the app
 * also has to show that error properly.
 */

const PAGES = ["/", "/activity", "/tasks", "/files", "/memory", "/usage", "/settings/models", "/settings/general", "/settings/tools", "/settings/security", "/settings/data"];
const CHATS = ["finished", "waiting", "paused", "failed"];
const CLICKABLE = 'button:visible, a:visible, summary:visible, input[type="checkbox"]:visible, [role="switch"]:visible, [role="menuitem"]:visible';
const LAYER = '[role="menu"]:visible, [role="dialog"]:visible';
/** What browsers say about requests that fail on purpose here. */
const EXPECTED = /Failed to load resource|net::ERR_|the server responded with a status/;

const chatPath = (index: number): string => {
  const { origins } = JSON.parse(readFileSync("test-results/filled.json", "utf8")) as { origins: Array<{ localStorage: Array<{ name: string; value: string }> }> };
  return origins.flatMap((origin) => origin.localStorage).find((entry) => entry.name === "chats")!.value.split(",")[index]!;
};

class Clicker {
  readonly crashes: string[] = [];
  clicks = 0;
  readonly missed: string[] = [];
  private last = "";

  constructor(private readonly page: Page, private readonly path: string) {
    const note = (text: string) => !EXPECTED.test(text) && this.crashes.push(`${this.last}: ${text.slice(0, 300)}`);
    page.on("pageerror", (error) => note(error.message));
    page.on("console", (message) => message.type() === "error" && note(message.text()));
    page.on("popup", (popup) => void popup.close());
  }

  private async fresh(): Promise<void> {
    await this.page.goto(this.path);
    await expect(this.page.locator("main").first()).toBeVisible();
    // Counting while the page still says "Loading" would skip most of it. It can take a minute when
    // the shared account has reached its limit of requests per minute.
    await this.page.waitForTimeout(150);
    // Several of these tests share one account and can reach its limit of requests per minute.
    while (await this.page.locator("main").getByText("Too many attempts").count()) {
      await this.page.waitForTimeout(10_000);
      await this.page.goto(this.path);
    }
    await expect(this.page.locator('main [role="status"]:visible')).toHaveCount(0, { timeout: 75_000 }).catch(() => undefined);
    await this.page.waitForTimeout(150);
  }

  private async click(target: Locator, where: string): Promise<boolean> {
    const name = await target.evaluate((element) => (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().slice(0, 50), undefined, { timeout: 1_000 }).catch(() => "");
    this.last = `${this.path} ${where} “${name}”`;
    const done = await target.click({ timeout: 1_500 }).then(() => true, () => false);
    if (!done) {
      if (await target.isEnabled({ timeout: 200 }).catch(() => true)) this.missed.push(this.last);
      return false;
    }
    this.clicks += 1;
    await this.page.waitForTimeout(200);
    if (await this.page.getByText("Something went wrong on this page").count()) this.crashes.push(`${this.last}: the page crashed`);
    return true;
  }

  async everything(): Promise<void> {
    await this.fresh();
    const total = await this.page.locator(CLICKABLE).count();
    expect(total, "there is something to click").toBeGreaterThan(3);
    for (let index = 0; index < total; index += 1) {
      await this.fresh();
      if (!(await this.click(this.page.locator(CLICKABLE).nth(index), "click"))) continue;
      const inside = await this.page.locator(LAYER).last().locator(CLICKABLE).count().catch(() => 0);
      for (let inner = 0; inner < inside; inner += 1) {
        await this.fresh();
        await this.click(this.page.locator(CLICKABLE).nth(index), "opening");
        await this.click(this.page.locator(LAYER).last().locator(CLICKABLE).nth(inner), "inside a menu or dialog,");
      }
    }
  }
}

async function check(page: Page, path: string): Promise<void> {
  test.setTimeout(400_000);
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "DELETE" || /logout|sessions|\/decision|\/approvals\//.test(request.url()) && request.method() === "POST") {
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "test", message: "Not in this test" } }) });
    }
    return route.continue();
  });
  const clicker = new Clicker(page, path);
  await clicker.everything();
  console.log(`${path}: ${clicker.clicks} clicks${clicker.missed.length ? `, not reachable: ${[...new Set(clicker.missed)].join(" | ")}` : ""}`);
  expect([...new Set(clicker.crashes)]).toEqual([]);
}

for (const path of PAGES) test(`clicking everything on ${path}`, async ({ page }) => check(page, path));
for (const [index, name] of CHATS.entries()) test(`clicking everything in a ${name} chat`, async ({ page }) => check(page, chatPath(index)));

/** Online there is no local model, and keys are connected. Pretends exactly that. */
for (const path of ["/", "/settings/models", "/usage"]) {
  test(`clicking everything on ${path} with connected keys`, async ({ page }) => {
    await page.route("**/api/providers", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as { providers: Array<Record<string, unknown> & { id: string; models: Array<Record<string, unknown>> }> };
      for (const provider of body.providers) {
        const local = provider.id === "ollama";
        Object.assign(provider, local ? { connected: false, enabled: false, unavailableReason: "Only on your own computer." } : { connected: true, enabled: provider.id !== "groq", keyHint: "a1b2", budget: provider.id === "anthropic" ? { limitUsd: 20, usedUsd: 1.234 } : null });
        provider.models.forEach((model, position) => Object.assign(model, { availability: ["available", "exhausted", "cooldown", "off"][position % 4], reason: position % 4 ? "Used up" : "", availableAt: position % 4 === 1 ? new Date(Date.now() + 3_600_000).toISOString() : null }));
      }
      return route.fulfill({ response, json: body });
    });
    await check(page, path);
  });
}
