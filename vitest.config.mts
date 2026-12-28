import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // This marker package intentionally throws outside a bundler; tests do not need it.
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    env: { MITRA_SECRET: "test-secret-test-secret-test-secret-000", NODE_ENV: "test" },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
