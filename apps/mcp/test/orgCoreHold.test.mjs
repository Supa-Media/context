// Every org on the new routing (SUPA-228 Step 0; Dev2, 2026-12-16: "every org needs the change").
// `CONTEXT_ORG_CORE_HOLD` once kept one leader's Product & Growth subtree on today's route in staging and production. It is
// left out of both now; the variable stays only as a rollback switch, and an absent one holds nothing back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { orgRouting } from "../src/workspaceStore/positionMail.js";

const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
// The `[vars]`-style tables of one environment: top level (""), "staging" or "preview".
function varsOf(env) {
  const header = env ? `[env.${env}.vars]` : "[vars]";
  const start = toml.indexOf(`\n${header}\n`);
  assert.ok(start >= 0, `wrangler.toml has ${header}`);
  const rest = toml.slice(start + header.length + 2);
  const end = rest.search(/^\[/m);
  return end < 0 ? rest : rest.slice(0, end);
}

for (const env of ["", "staging"]) {
  test(`${env || "production"} sets CONTEXT_ORG_CORE on and holds no position back`, () => {
    const vars = varsOf(env);
    assert.match(vars, /^CONTEXT_ORG_CORE = "on"$/m);
    assert.doesNotMatch(vars, /^CONTEXT_ORG_CORE_HOLD\s*=/m, "no org is held on today's route");
  });
}

test("an absent hold routes every position, Product & Growth included, on the new model", () => {
  assert.deepEqual(orgRouting({ CONTEXT_ORG_CORE: "on" }, "@supa"), { hold: [] });
  // The switch still works as a rollback, if it is ever set again.
  assert.deepEqual(orgRouting({ CONTEXT_ORG_CORE: "on", CONTEXT_ORG_CORE_HOLD: "pos-18" }, "@supa"), { hold: ["pos-18"] });
});
