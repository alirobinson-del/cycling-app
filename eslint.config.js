import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules", "**/dist", "research_notes", "reports", "supabase/functions/*/index.js"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["apps/web/**"], languageOptions: { globals: { ...globals.browser } } },
  { files: ["apps/web/public/sw.js"], languageOptions: { globals: { ...globals.serviceworker } } },
  { files: ["scripts/**", "*.config.*"], languageOptions: { globals: { ...globals.node } } },
  { files: ["server/deploy/**"], languageOptions: { globals: { Deno: "readonly" } } },
  {
    // Spec 4.6: only the commit path may import the Intervals.icu write helper.
    files: ["**/*.ts"],
    ignores: ["server/src/commit.ts", "server/src/intervals-write.ts", "server/src/index.ts", "server/src/worker.ts", "server/src/coach-handler.ts", "server/test/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", { patterns: [{ group: ["**/intervals-write*"], allowTypeImports: true, message: "Only commit.ts may write to Intervals.icu (spec 4.6)." }] }]
    }
  }
);
