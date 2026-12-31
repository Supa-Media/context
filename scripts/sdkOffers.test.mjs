// What apps offer each other is a promise: another app's screen may already show it (packages/sdk/offers.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineApp } from "../packages/sdk/app.js";
import { brokenPromises, currentName, offeredBy } from "../packages/sdk/offers.js";
import { checkOffers } from "./sdk-guard.mjs";
import { APPS, LIST, listText, shownIn, usesProblems } from "./sdk-offers.mjs";

const garden = (over = {}) => defineApp({
  id: "garden", name: "Garden", version: "1.0.0", schemaVersion: 1, permissions: ["notes.read", "notes.write"],
  indexes: [], actions: [], views: [{ id: "beds" }],
  ui: { description: "Beds and plants", offMeans: "Beds show as files.", surfaces: [{ id: "folder", role: "beds", view: "beds" }] },
  offers: [
    { id: "garden.plant", permission: "notes.write" },
    { folder: "beds", columns: { title: "text", crops: "list" } },
  ],
  ...over,
});
const offers = (...items) => garden({ offers: items });
const PLANT = { id: "garden.plant", permission: "notes.write" };
const BEDS = { folder: "beds", columns: { title: "text", crops: "list" } };

test("the committed list is what the bundled apps offer", () => {
  assert.equal(readFileSync(LIST, "utf8"), listText(), "run node scripts/sdk-offers.mjs --write");
});

test("every bundled app lists what it shows from others, and draws its pages with and without it", () => {
  assert.ok(APPS.length > 0);
  for (const app of APPS) assert.deepEqual(usesProblems(app, `packages/${app.id}`), []);
});

test("an app offers only its own actions and the folders it draws", () => {
  assert.deepEqual(offeredBy([garden()]), {
    actions: { "garden.plant": { permission: "notes.write" } },
    folders: { beds: { columns: { crops: { list: true }, title: { text: true } } } },
    indexes: {},
  });
  for (const bad of [
    [{ ...PLANT, id: "kitchen.cook" }], [{ ...PLANT, id: "plant" }], [{ ...PLANT, id: "garden." }], [{ ...PLANT, permission: "notes.admin" }],
    [{ id: "garden.plant" }], [{ ...PLANT, was: [] }], [{ ...PLANT, was: ["garden.plant"] }], [{ ...PLANT, was: ["kitchen.cook"] }],
    [PLANT, PLANT], [{ ...PLANT, press() {} }],
    [{ ...BEDS, folder: "projects" }], [{ ...BEDS, columns: {} }], [{ ...BEDS, columns: { title: "number" } }], [{ ...BEDS, columns: null }],
    [{ ...BEDS, filter: [] }], [{ ...BEDS, filter: ["soil"] }], [{ ...BEDS, filter: ["crops"] }], [{ ...BEDS, filter: ["title", "title"] }], [{ ...BEDS, filter: ["constructor"] }],
    [{ ...BEDS, columns: ["title"] }], [{ ...BEDS, columns: { constructor: "text" } }],
  ]) assert.throws(() => offers(...bad), TypeError, JSON.stringify(bad));
  assert.throws(() => garden({ permissions: ["notes.read"] }), /offer permission/);
});

test("an app uses only what is another's", () => {
  assert.deepEqual(garden({ uses: [{ id: "kitchen.cook" }, { folder: "recipes" }] }).uses, [{ id: "kitchen.cook" }, { folder: "recipes" }]);
  for (const bad of [[{ id: "garden.plant" }], [{ folder: "beds" }], [{ id: "cook" }], [{}], [{ folder: "recipes", columns: [] }], [{ folder: "a" }, { folder: "a" }]]) {
    assert.throws(() => garden({ uses: bad }), TypeError, JSON.stringify(bad));
  }
});

test("two offers never share a name, old ones included", () => {
  const other = { ...garden(), id: "other", offers: [{ id: "garden.plant", permission: "notes.read" }] };
  assert.throws(() => offeredBy([garden(), other]), /Two offers have the name garden\.plant/);
  assert.throws(() => offeredBy([offers({ ...PLANT, was: ["garden.sow"] }, { ...PLANT, id: "garden.sow" })]), /garden\.sow/);
  assert.throws(() => offeredBy([garden(), { offers: [BEDS] }]), /Two apps offer the folder beds/);
});

test("a renamed action is refused until it keeps its old name, for good", () => {
  const first = offeredBy([offers(PLANT)]);
  const renamed = { ...PLANT, id: "garden.make_bed" };
  assert.match(brokenPromises(first, offeredBy([offers(renamed)])).join(), /garden\.plant .*was: \["garden\.plant"\]/);
  const kept = offeredBy([offers({ ...renamed, was: ["garden.plant"] })]);
  assert.deepEqual(brokenPromises(first, kept), []);
  assert.equal(currentName(kept, "garden.plant"), "garden.make_bed");
  assert.equal(currentName(kept, "garden.make_bed"), "garden.make_bed");
  assert.equal(currentName(kept, "constructor"), undefined);
  // Dropped later, or lost in a second rename: refused again.
  assert.match(brokenPromises(kept, offeredBy([offers(renamed)])).join(), /garden\.plant/);
  assert.match(brokenPromises(kept, offeredBy([offers({ ...PLANT, id: "garden.bed", was: ["garden.make_bed"] })])).join(), /garden\.plant/);
  assert.deepEqual(brokenPromises(kept, offeredBy([offers({ ...PLANT, id: "garden.bed", was: ["garden.make_bed", "garden.plant"] })])), []);
});

test("an old name never comes to mean another action, and an action never asks for more", () => {
  const kept = offeredBy([offers({ ...PLANT, id: "garden.make_bed", was: ["garden.plant"] })]);
  assert.match(brokenPromises(kept, offeredBy([offers({ ...PLANT, id: "garden.make_bed" }, PLANT)])).join(), /garden\.plant was another name for garden\.make_bed/);
  assert.deepEqual(brokenPromises(kept, offeredBy([offers({ ...PLANT, was: ["garden.make_bed"] })])), []);
  const read = offeredBy([offers({ ...PLANT, permission: "notes.read" })]);
  assert.match(brokenPromises(read, offeredBy([offers(PLANT)])).join(), /garden\.plant .*needs notes\.write/);
  assert.deepEqual(brokenPromises(offeredBy([offers(PLANT)]), read), []);
});

test("an offered folder or column is never taken back, renamed or retyped, and new ones are welcome", () => {
  const before = offeredBy([offers(BEDS)]);
  const after = columns => offeredBy([offers({ folder: "beds", columns })]);
  assert.match(brokenPromises(before, offeredBy([offers()])).join(), /beds folder/);
  assert.match(brokenPromises(before, after({ name: "text", crops: "list" })).join(), /column title .*gone/);
  assert.match(brokenPromises(before, after({ title: "text", crops: "text" })).join(), /column crops was list and is now text/);
  assert.deepEqual(brokenPromises(before, after({ title: "text", crops: "list", soil: "text" })), []);
});

test("a column offered as a filter stays one", () => {
  const plain = offeredBy([offers(BEDS)]);
  const filtered = offeredBy([offers({ ...BEDS, filter: ["title"] })]);
  assert.deepEqual(filtered.folders.beds.columns, { crops: { list: true }, title: { text: true, filter: true } });
  assert.match(brokenPromises(filtered, plain).join(), /column title is offered as a filter/);
  assert.deepEqual(brokenPromises(plain, filtered), []);
});

const PICKINGS = { id: "pickings", version: 1, scope: "workspace", where: { field: "type", op: "equals", value: "picking" }, fields: ["type", "weight", "recipe"], orderBy: { field: "path", direction: "asc" }, include: [] };
const PICKED = { index: "pickings", columns: { title: "text", weight: "text", recipe: "text" }, filter: ["recipe"] };

test("an app offers what its own workspace index holds, for good", () => {
  const indexes = [PICKINGS, { id: "beds", version: 1, fields: ["recipe"] }, { ...PICKINGS, id: "numbered", where: { field: "id", op: "workspaceId" } }];
  const picking = (over = {}, ...more) => garden({ indexes, offers: [{ ...PICKED, ...over }, ...more] });
  const list = offeredBy([picking()]);
  assert.deepEqual(list.indexes, { "garden.pickings": { columns: { recipe: { text: true, filter: true }, title: { text: true }, weight: { text: true } } } });
  for (const over of [{ index: "beds" }, { index: "numbered" }, { index: "gone" }, { filter: undefined }, { filter: [] }, { filter: ["title"] }, { filter: ["weight", "soil"] },
    { columns: { recipe: "text", soil: "text" } }, { columns: { recipe: "text", type: "text" } }, { columns: { recipe: "list" } }]) {
    assert.throws(() => picking(over), TypeError, JSON.stringify(over));
  }
  assert.throws(() => offeredBy([picking({}, { id: "garden.pickings", permission: "notes.read" })]), /Two offers have the name garden\.pickings/);
  assert.match(brokenPromises(list, offeredBy([garden()])).join(), /garden\.pickings index is offered/);
  assert.match(brokenPromises(list, offeredBy([picking({ columns: { recipe: "text", title: "text" } })])).join(), /column weight .*gone/);
  // A list from before indexes could be offered.
  assert.deepEqual(brokenPromises({ actions: {}, folders: {} }, list), []);
  assert.deepEqual(garden({ uses: [{ index: "kitchen.menus" }] }).uses, [{ index: "kitchen.menus" }]);
  assert.throws(() => garden({ uses: [{ index: "garden.pickings" }] }), /use/);
  assert.throws(() => garden({ uses: [{ index: "menus" }] }), TypeError);
});

test("the guard compares the list with the one on main", () => {
  const before = JSON.stringify(offeredBy([garden()]));
  const git = has => (command, ...rest) => command === "ls-tree" ? (has ? LIST + "\n" : "") : (assert.deepEqual(rest, ["base:" + LIST]), before);
  assert.throws(() => checkOffers("base", git(true), { actions: {}, folders: {}, indexes: {} }), /garden\.plant[^]*beds folder/);
  checkOffers("base", git(true), JSON.parse(before));
  // The change that adds the list has nothing to compare with.
  checkOffers("base", git(false), { actions: {}, folders: {}, indexes: {} });
});

test("what a screen shows from others is read from its source", () => {
  const read = code => shownIn("a.tsx", code);
  assert.deepEqual(read('import { IfRows, IfAction, IfFolder } from "@context/sdk/together"; const a = <IfRows folder="beds" select={["title"]} limit={3}>{() => <IfAction id={"garden.plant"} from={n} otherwise={<IfFolder folder="recipes">x</IfFolder>} />}</IfRows>;'),
    { shown: ["beds", "garden.plant", "recipes"], unclear: [] });
  assert.deepEqual(read('const a = <IfRows index="garden.pickings" limit={3} />;'), { shown: ["garden.pickings"], unclear: [] });
  for (const code of ["<IfRows index={name} />", "<IfAction id={name} from={n} />", "<IfAction {...all} />", 'import { IfAction as Button } from "@context/sdk/together";',
    "createElement(IfAction, { id })", "const Mine = IfRows;",
    'const a = <T.IfRows folder="beds" />;', 'const a = <P.IfAction id="garden.plant" from={n} />;', 'const a = <IfAction id="garden.plant" {...all} />;', "const P = make.createParts(list);"]) assert.equal(read(code).unclear.length, 1, code);
});

test("an app that shows something unlisted, or lists something it doesn't show, is told", () => {
  const root = mkdtempSync(join(tmpdir(), "offers-"));
  try {
    const offered = offeredBy([garden()]);
    const kitchen = uses => ({ id: "kitchen", uses });
    writeFileSync(join(root, "Page.tsx"), '<IfRows folder="beds" />');
    assert.match(usesProblems(kitchen(), root, offered).join(), /shows beds: add it/);
    assert.match(usesProblems(kitchen([{ folder: "beds" }]), root, offered).join(), /draw its pages with togetherCases/);
    mkdirSync(join(root, "tests"));
    writeFileSync(join(root, "tests/together.test.ts"), "togetherCases(app, {})");
    assert.deepEqual(usesProblems(kitchen([{ folder: "beds" }]), root, offered), []);
    assert.match(usesProblems(kitchen([{ folder: "beds" }, { id: "garden.plant" }]), root, offered).join(), /no longer shows garden\.plant/);
    assert.match(usesProblems(kitchen([{ folder: "beds" }]), root, { actions: {}, folders: {}, indexes: {} }).join(), /no app offers/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
