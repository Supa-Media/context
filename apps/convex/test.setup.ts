/// <reference types="vite/client" />
/**
 * Module map for `convex-test`.
 *
 * `convexTest(schema, modules)` needs every function module eagerly globbed —
 * it has no filesystem access of its own. Keep the ignore list in sync with
 * what the Convex CLI itself skips (`_generated/*.js` is included because the
 * generated `api` object is a real runtime module).
 */
const functions = import.meta.glob([
  "./**/*.ts",
  "./_generated/**/*.js",
  "!./__tests__/**",
  "!./node_modules/**",
  "!./*.config.ts",
  "!./*.setup.ts",
]);

/** `functions/testAccess`: access written on those rows. `functions/testRows`: Convex's rows as the test worlds without a workspace object read them (`__tests__/standIn/`). */
export const modules: Record<string, () => Promise<any>> = { ...functions, "./functions/testRows.ts": () => import("./__tests__/standIn/rows.helpers"), "./functions/testKeyed.ts": () => import("./__tests__/standIn/keyedRows.helpers"), "./functions/testShareLinks.ts": () => import("./__tests__/standIn/shareLinks.helpers"), "./functions/testAccess.ts": () => import("./__tests__/standIn/setAccess.helpers") };
