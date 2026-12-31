// Who a project goes up to: its owner, its area's owner, the org lead (`src/projects/object/projectLadder.js`, SUPA-473).
// Made-up people, bots and areas. The real wiring, over notes, is in `obligationLogNewProject.test.mjs`.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. only the area itself looked at, not those above it → "the nearest area up" fails.
//  2. the org lead dropped → "a person's step" fails. 3. the first seat with no parent taken → "several tops" fails.
//  4. `isPerson` always false → "a person's step" fails. 5. `area: false` ignored → "the nearest area up" fails.
//  7. `standInOf` or the lead's seats not pushed → "stands in for the lead" fails.
//  6. `reads` dropped → "may not open" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { positionByIdOrAlias } from "../src/workspaceStore/orgChart.js";
import { areasUp, leadSeat, projectLadder } from "../src/projects/object/projectLadder.js";

const bot = (id, actor, parent, areas = [], more = {}) => ({ id, kind: "bot", actor, parent, areas, ...more });
const person = (id, handle, parent, areas = []) => ({ id, kind: "human", actor: `user-${id}`, handle, parent, areas });
const SEATS = [
  bot("pos-9", "stray", null),
  person("pos-1", "@ada", null),
  person("pos-2", "@ben", "pos-1", ["growth"]),
  bot("pos-3", "chief", "pos-1", ["ops"], { aliases: ["ops-lead"], title: "Head of operations" }),
  bot("pos-4", "maker", "pos-2", ["product"]),
  bot("pos-5", null, "pos-3", ["ops/Metrics"]),
  bot("pos-6", "helper", "pos-3", ["ops/Old"]),
];
const AREAS = {
  "org/areas": { owner: "@ada" },
  "org/areas/growth": { owner: "@ben", delegate: "Seller" },
  "org/areas/ops/Old": { area: false, owner: "Helper" },
  "org/areas/ops/Books": { owner: "Counter" },
};
const BOTS = { stray: 1, chief: 1, maker: 1, helper: 1, seller: 1, counter: 1, aide: 1, ben: 1 };
const ladder = (props, { seats = SEATS, areasRoot = "org/areas", areas = AREAS, assistants = { ada: "aide" }, standIns = {}, reads, path } = {}) =>
  projectLadder({
    seats, areasRoot, reads, seatNamed: positionByIdOrAlias,
    areaProps: (folder) => areas[folder] ?? null,
    botOf: (name) => (BOTS[String(name).toLowerCase()] ? String(name).toLowerCase() : null),
    assistantOf: (handle) => assistants[String(handle).replace("@", "")] ?? null,
    standInOf: (handle) => standIns[String(handle).replace("@", "")] ?? null,
  })(props, path);

test("the project's owner, then the nearest area up that has one, then the org lead, each once", () => {
  assert.deepEqual(ladder({ owner: "Maker", area: "ops/Books" }), ["maker", "counter", "chief", "aide"]);
  assert.deepEqual(ladder({ owner: "chief", area: "ops/Metrics/Daily" }), ["chief", "aide"], "past an empty seat");
  assert.deepEqual(ladder({ owner: "maker", area: "ops/Old" }), ["maker", "chief", "aide"], "a folder that is no area");
  assert.deepEqual(ladder({ owner: "Maker, Seller", area: "product" }), ["maker", "seller", "aide", "chief"]);
});

test("no area, or one that is nowhere, goes to the org lead, and no owner to the area's", () => {
  for (const area of [undefined, "", "SEO and more", false, 7]) assert.deepEqual(ladder({ owner: "maker", area }), ["maker", "aide", "chief"], String(area));
  assert.deepEqual(ladder({ area: "ops" }), ["chief", "aide"]);
  assert.deepEqual(ladder({}), ["aide", "chief"]);
  assert.deepEqual(ladder(null), ["aide", "chief"]);
  assert.deepEqual(ladder({ owner: "nobody here" }, { seats: [], areasRoot: null }), [], "nothing to read: nobody");
  assert.deepEqual(ladder({ area: "ops/Books" }, { seats: [] }), ["counter", "aide"], "no chart: the areas' own owner lines");
});

test("a person's step is the bot acting for them there, else their assistant, else the next step; never the bot that shares their name", () => {
  assert.deepEqual(ladder({ owner: "@ada", area: "growth" }), ["aide", "seller", "chief"]);
  assert.deepEqual(ladder({ owner: "@ben", area: "ops" }), ["chief", "aide"], "ben's assistant is Tex or nobody");
  assert.deepEqual(ladder({ area: "growth" }, { areas: {} }), ["aide", "chief"]);
});

test("an owner is found by the position it holds, however it is written", () => {
  for (const owner of ["ops-lead", "role:ops-lead", "role:pos-3", "Head of operations"]) assert.equal(ladder({ owner })[0], "chief", owner);
});

test("an area is read from the workspace, from where the areas were, or from the areas folder, in any case", () => {
  for (const area of ["ops/Metrics", "org/areas/ops/Metrics", "areas/OPS/metrics", "/org/areas/ops/Metrics/about.md"]) assert.deepEqual(ladder({ area }), ["chief", "aide"], area);
  assert.deepEqual(areasUp("areas/a/b", "org/areas"), ["a/b", "a", ""]);
});

test("who stands in for the lead: the bot their card names for what goes unanswered, then the bots that report to them", () => {
  assert.deepEqual(ladder({}, { standIns: { ada: "counter" } }), ["aide", "counter", "chief"]);
  assert.deepEqual(ladder({}, { assistants: {}, areas: {} }), ["chief"], "a lead with no assistant");
});

test("a bot whose person may not open the project is passed over, and of several tops the one with most under it leads", () => {
  assert.deepEqual(ladder({ owner: "maker", area: "ops" }, { path: "projects/p/about.md", reads: (name) => name !== "chief" }), ["maker", "aide"], "may not open");
  assert.equal(leadSeat(SEATS).id, "pos-1", "several tops");
  assert.equal(leadSeat([]), null);
});
