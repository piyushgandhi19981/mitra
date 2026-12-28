import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Server code must log through the redacting logger so secrets never reach the console.
    files: ["src/server/**/*.ts", "src/app/api/**/*.ts"],
    rules: { "no-console": "error" },
  },
  globalIgnores([".next/**", "node_modules/**", "mobile/**", "next-env.d.ts", "coverage/**", "test-results/**"]),
]);
