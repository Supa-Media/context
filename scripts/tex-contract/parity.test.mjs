/**
 * The contract is the only copy of what Context takes from Tex; Tex checks its own side against the published
 * package. These tests check the contract's own shape.
 *
 *   node --test scripts/tex-contract/parity.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const contract = (name) => require(join(ROOT, "packages/shared/src/texContract", name));

test("every new contract module has its types", () => {
  for (const name of ["texSteps", "capabilities", "texNumber", "texSettings", "texStateFiles", "reactEmoji", "engineChoice", "turnOwner", "workList", "botRun", "botDoor", "nodeRunner", "planModel"]) {
    assert.ok(existsSync(join(ROOT, `packages/shared/src/texContract/${name}.d.cts`)), `${name}.d.cts`);
  }
});

// Search stays in Context (Dev, D4) and the Lab, now in Tex, reads its config through the contract; the display-text
// helper the Lab's pages use is the same. Unlike Tex's copies these sources stay here, so these never skip.
test("the search config and display text read the same through the contract", () => {
  const read = (path) => readFileSync(join(ROOT, path), "utf8");
  assert.equal(read("packages/shared/src/texShared/searchConfig.json"), read("apps/mcp/src/search/config/searchConfig.json"), "copy apps/mcp/src/search/config/searchConfig.json");
  assert.equal(read("packages/shared/src/texShared/searchConfig.d.cts"), read("apps/mcp/src/search/config/searchConfig.d.cts"));
  const source = read("apps/mcp/src/search/config/searchConfig.cjs").replace('require("../../../../../packages/shared/src/texContract/searchSettings.cjs")', 'require("../texContract/searchSettings.cjs")');
  assert.equal(read("packages/shared/src/texShared/searchConfig.cjs"), source, "copy apps/mcp/src/search/config/searchConfig.cjs");
  assert.equal(read("packages/shared/src/texShared/displayText.cjs"), read("packages/shared/src/displayText.cjs"), "copy packages/shared/src/displayText.cjs");
  assert.deepEqual(require(join(ROOT, "packages/shared/src/texShared/searchConfig.cjs")).SEARCH_CONFIG, require(join(ROOT, "apps/mcp/src/search/config/searchConfig.cjs")).SEARCH_CONFIG);
});
