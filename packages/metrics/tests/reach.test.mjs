/** Metrics reaches only itself, the SDK and the shared package, so it can be taken out without touching the app. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOME = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHARED = resolve(HOME, "../shared");
const NAMED = /^(@context\/(sdk|shared|metrics)(\/|$)|react$|react-native$)/;

export function strays(file, text) {
  return [...text.matchAll(/(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*["']([^"']+)["']/g)]
    .map(([, said]) => said)
    .filter((said) => {
      if (!said.startsWith(".")) return !NAMED.test(said);
      const to = resolve(dirname(file), said);
      return ![HOME, SHARED].some((folder) => to.startsWith(`${folder}/`));
    });
}

test("nothing in the package reaches the app or the gateway", () => {
  const files = readdirSync(HOME, { recursive: true }).filter((path) => /\.[cm]?[jt]sx?$/.test(path) && !/(^|\/)(node_modules|tests)\//.test(path));
  const found = files.flatMap((path) => strays(join(HOME, path), readFileSync(join(HOME, path), "utf8")).map((said) => `${relative(HOME, join(HOME, path))}: ${said}`));
  assert.deepEqual(found, []);
});

test("the check sees a stray", () => {
  const file = join(HOME, "rules/verdict.ts");
  assert.deepEqual(strays(file, 'import { a } from "../../../apps/mcp/src/x.js";\nexport * from "../formula/index.js";'), ["../../../apps/mcp/src/x.js"]);
});
