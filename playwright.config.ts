import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Tests the built app in a real browser. The AI is a script (tests/helpers/scripted-model.mjs), so
 * the results are the same every time and nothing is sent anywhere.
 * First run: npm run build
 */
const PORT = 3210;
const MODEL_PORT = 11_998;
const site = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: site,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    actionTimeout: 15_000,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  projects: [
    { name: "account", testMatch: "account.setup.ts" },
    { name: "computer", dependencies: ["account"], testMatch: "*.spec.ts", testIgnore: ["phone.spec.ts", "clicks.spec.ts"], use: { ...devices["Desktop Chrome"], storageState: "test-results/signed-in.json" } },
    { name: "phone", dependencies: ["account"], testMatch: "phone.spec.ts", use: { ...devices["Pixel 7"], storageState: "test-results/signed-in.json" } },
    { name: "filled", dependencies: ["account"], testMatch: "filled.setup.ts" },
    { name: "clicks", dependencies: ["filled"], testMatch: "clicks.spec.ts", fullyParallel: true, use: { ...devices["Desktop Chrome"], storageState: "test-results/filled.json" } },
    { name: "clicks-phone", dependencies: ["filled"], testMatch: "clicks.spec.ts", fullyParallel: true, use: { ...devices["Pixel 7"], colorScheme: "dark", storageState: "test-results/filled.json" } },
  ],
  webServer: [
    { command: `node tests/helpers/scripted-model.mjs ${MODEL_PORT}`, url: `http://127.0.0.1:${MODEL_PORT}/api/tags` },
    {
      command: `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${PORT}`,
      url: `${site}/api/setup`,
      // A new, empty database for every test run. Your own data in .data/ is never touched.
      env: { MITRA_DATA_DIR: path.join(os.tmpdir(), `mitra-e2e-${Date.now()}`), OLLAMA_URL: `http://127.0.0.1:${MODEL_PORT}` },
    },
  ],
});
