/** One list of every area under the open folder, however deep each one is, and nothing that isn't an area. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { areaTree } from "../rules/seat.js";

const flat = async () => (await import("../rules/flat.js").catch(() => assert.fail("packages/areas/rules/flat.js isn't there yet, or can't be read"))).flatAreas;
const about = (folder, properties = {}) => ({ path: `${folder}/about.md`, properties });
const NOTES = [
  about("areas"),
  about("areas/kitchen", { owner: "@ada" }),
  // An area only because its note keeps metrics, and one three deep under it.
  about("areas/kitchen/suppliers", { metrics: ["Late deliveries, target at most 2"] }),
  about("areas/kitchen/suppliers/waste", { metrics: ["Waste"] }),
  // Says it is not an area; one inside it says nothing either way.
  about("areas/old", { area: "false", owner: "@ada" }),
  // A plain folder inside an area: notes, not an area.
  about("areas/kitchen/recipes", { title: "Recipes" }),
  { path: "areas/kitchen/recipes/soup.md", properties: {} },
  // An area because it says so, with nothing else.
  about("areas/kitchen/garden", { area: "true" }),
  // A folder straight in the Areas folder is an area without saying anything.
  about("areas/bookings"),
];
const folders = async (folder) => (await flat())(areaTree(folder, "areas", NOTES)).map((node) => node.seat.folder);

test("areas at every depth stand in one list, by name", async () => {
  assert.deepEqual(await folders("areas"), ["areas/bookings", "areas/kitchen/garden", "areas/kitchen", "areas/kitchen/suppliers", "areas/kitchen/suppliers/waste"]);
});

test("one that says area: false, and a plain folder, are left out", async () => {
  const found = await folders("areas");
  assert.ok(!found.includes("areas/old"));
  assert.ok(!found.includes("areas/kitchen/recipes"));
});

test("an open area lists what is under it and never itself", async () => {
  assert.deepEqual(await folders("areas/kitchen"), ["areas/kitchen/garden", "areas/kitchen/suppliers", "areas/kitchen/suppliers/waste"]);
  assert.deepEqual(await folders("areas/bookings"), []);
});

test("the tree it was made from is left as it was", async () => {
  const tree = areaTree("areas", "areas", NOTES);
  const before = JSON.stringify(tree);
  (await flat())(tree);
  assert.equal(JSON.stringify(tree), before);
});

test("two areas of one name keep one order, by folder", async () => {
  const notes = [about("areas"), about("areas/b"), about("areas/a"), about("areas/b/team", { area: "true" }), about("areas/a/team", { area: "true" })];
  for (const order of [notes, [...notes].reverse()]) {
    assert.deepEqual((await flat())(areaTree("areas", "areas", order)).map((node) => node.seat.folder), ["areas/a", "areas/b", "areas/a/team", "areas/b/team"]);
  }
});
