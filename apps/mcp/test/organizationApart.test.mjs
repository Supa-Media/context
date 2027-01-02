// What decides or delivers by a position takes nothing from Organization, the app that keeps the org chart (SUPA-541;
// docs/decisions/app-and-console/organization-apart.md). What a build without it does is in `authorityNoOrganization.test.mjs`
// and `assistantAdmin.test.mjs`.
//
// Sabotage, confirmed: `organizationFiles` imported in `approvals/authorityAction.js` fails the first test.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { appPart, partsOf } from "../src/apps/parts.js";
import { partBindings } from "../src/apps/bindings/parts.js";
import { positionCardsHere, positionsHere, simulateHere } from "../src/seats/positionsHere.js";

const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => name.endsWith(".js"));
const importsOf = (from) =>
  [...readFileSync(new URL(from, SRC), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["'](\.[^"']+)["']/g)].map(([, spec]) => new URL(spec, new URL(from, SRC)).href.replace(SRC.href, ""));
const takes = (from, to) => files.filter((name) => name.startsWith(from)).flatMap((name) => importsOf(name).filter((taken) => taken.startsWith(to)).map((taken) => `${name} takes ${taken}`)).sort();

test("approvals, asks, mail, bots and who may act for whom take nothing from Organization", () => {
  assert.ok(files.includes("organization/parts.js") && files.includes("seats/assistantPowers.js"), "the scan sees them");
  for (const folder of ["approvals/", "asks/", "botOrder/", "botRunner/", "mail/", "seats/"]) assert.deepEqual(takes(folder, "organization/"), [], folder);
});

test("only the app bindings reach Organization's parts", () => {
  assert.deepEqual(files.filter((name) => importsOf(name).includes("organization/parts.js")), ["apps/bindings/parts.js"]);
});

test("outside the app and its bindings nothing imports Organization", () => {
  const imports = files
    .filter((name) => !name.startsWith("organization/") && !name.startsWith("apps/bindings/"))
    .flatMap((name) => importsOf(name).filter((taken) => taken.startsWith("organization/")).map((taken) => `${name} takes ${taken}`));
  assert.deepEqual(imports, []);
});

// The simulator replays decisions with the rules approvals decide by.
test("Organization takes from approvals only what its simulator replays", () => {
  assert.deepEqual(takes("organization/", "approvals/"), [
    "organization/orgSim/action.js takes approvals/decisionPolicy.js",
    "organization/orgSim/engine.js takes approvals/approvalPolicy.js",
    "organization/orgSim/engine.js takes approvals/decisionRoute.js",
    "organization/orgSim/engine.js takes approvals/dependencyReplay.js",
  ]);
});

test("one app says what the positions are: a second is refused, never picked", () => {
  for (const name of ["organizationFiles", "positionCards", "simulateOrganization"]) {
    assert.equal(typeof appPart(name), "function", name);
    assert.throws(() => partsOf(() => ({ ...partBindings, other: { [name]: () => null } }))(name), /Two apps with a part named/);
  }
});

test("no such app says so, and a chart that can't be read is passed on as it is", async () => {
  const none = async () => null;
  assert.deepEqual(await positionsHere({}, none), { positions: [], issues: [], canCreate: false, absent: true });
  assert.deepEqual(await positionCardsHere({}, none), {});
  assert.equal((await simulateHere({}, {}, none)).simulated, false);
  await assert.rejects(positionsHere({}, async () => async () => { throw new Error("no answer"); }), /no answer/);
  const partial = { positions: [], issues: ["Organization files are unavailable."], canCreate: false };
  assert.equal(await positionsHere({}, async () => async () => partial), partial);
  // With the app there, each part is handed what it was asked with, in the same order.
  const ctx = { store: "store" };
  const input = { chart: {}, files: {} };
  const heard = async (store, name) => (assert.deepEqual([store, typeof name], ["store", "string"]), async (...given) => given);
  assert.deepEqual([await positionsHere(ctx, heard), await positionCardsHere(ctx, heard), await simulateHere(ctx, input, heard)], [[ctx], [ctx], [ctx, input]]);
});
