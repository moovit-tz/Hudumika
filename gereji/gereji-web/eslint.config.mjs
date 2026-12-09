import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Gereji keeps no database of its own: every read and write goes to Hudumika's API
  // (lib/hudumika/client.ts). Block the old SQLite/Drizzle layer from coming back.
  {
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "@/lib/db", message: "Gereji has no local database. Use lib/data/* (Hudumika's API)." }],
        patterns: [
          { group: ["@/db/*", "drizzle-orm", "drizzle-orm/*", "better-sqlite3", "@libsql/*"], message: "Gereji has no local database. Use lib/data/* (Hudumika's API)." },
        ],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
