// An app says which signals it sends and which it hears (packages/sdk/offers.js). Like an offer, a sent signal is a
// promise: another app may already listen for it, so it is never taken back. Made-up apps only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineApp } from "../packages/sdk/app.js";
import { brokenPromises, offeredBy } from "../packages/sdk/offers.js";
import { usesProblems } from "./sdk-offers.mjs";

const app = (id, over = {}) => defineApp({ id, name: "Fake", version: "1.0.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [], ...over });
const WILTED = { id: "garden.wilted", about: "note", data: { bed: "note" } };
const garden = (...emits) => app("garden", { emits });
const kitchen = (...listens) => app("kitchen", { listens });

test("an app names the signals it sends and the ones it hears, and they come back frozen", () => {
  const sends = garden(WILTED, { id: "garden.watered", about: "note", data: {} });
  assert.deepEqual(sends.emits, [WILTED, { id: "garden.watered", about: "note", data: {} }]);
  assert.ok(Object.isFrozen(sends.emits) && Object.isFrozen(sends.emits[0]) && Object.isFrozen(sends.emits[0].data));
  const hears = kitchen({ id: "garden.wilted" });
  assert.deepEqual(hears.listens, [{ id: "garden.wilted" }]);
  assert.ok(Object.isFrozen(hears.listens) && Object.isFrozen(hears.listens[0]));
  assert.ok(!Object.hasOwn(app("garden"), "emits") && !Object.hasOwn(app("garden"), "listens"), "an app that says nothing stays as it was");
});

test("a signal is its app's own, is about one note, and carries note IDs and nothing else", () => {
  for (const bad of [
    { ...WILTED, id: "kitchen.wilted" }, { ...WILTED, id: "wilted" }, { ...WILTED, id: "garden." }, { ...WILTED, id: "garden.a b" },
    { ...WILTED, about: "person" }, { ...WILTED, about: undefined }, { id: "garden.wilted", about: "note" },
    { ...WILTED, data: { bed: "text" } }, { ...WILTED, data: { bed: "number" } }, { ...WILTED, data: null }, { ...WILTED, data: ["bed"] },
    { ...WILTED, data: { constructor: "note" } }, { ...WILTED, data: { "a b": "note" } },
    { ...WILTED, data: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`bed${i}`, "note"])) },
    { ...WILTED, words: "text" }, { ...WILTED, send() {} },
    { ...WILTED, was: [] }, { ...WILTED, was: ["garden.wilted"] }, { ...WILTED, was: ["kitchen.wilted"] },
  ]) assert.throws(() => garden(bad), TypeError, JSON.stringify(bad));
  assert.throws(() => garden(WILTED, WILTED), TypeError, "the same one twice");
  assert.throws(() => garden(...Array.from({ length: 17 }, (_, i) => ({ ...WILTED, id: `garden.s${i}` }))), TypeError, "sixteen at most");
});

test("an app hears only another's signals, and needs to read notes to hear any", () => {
  for (const bad of [{ id: "kitchen.cooked" }, { id: "wilted" }, {}, { id: "garden.wilted", about: "note" }]) assert.throws(() => kitchen(bad), TypeError, JSON.stringify(bad));
  assert.throws(() => kitchen({ id: "garden.wilted" }, { id: "garden.wilted" }), TypeError);
  assert.throws(() => app("kitchen", { permissions: [], listens: [{ id: "garden.wilted" }] }), TypeError);
  assert.throws(() => app("garden", { permissions: [], emits: [WILTED] }), TypeError);
});

test("the list of offers says which signals are sent, and is unchanged while nobody sends one", () => {
  assert.deepEqual(offeredBy([app("garden")]), { actions: {}, folders: {}, indexes: {} });
  assert.deepEqual(offeredBy([kitchen({ id: "garden.wilted" }), garden(WILTED, { id: "garden.dug", about: "note", data: {}, was: ["garden.turned", "garden.raked"] })]).signals, {
    "garden.dug": { about: "note", data: {}, was: ["garden.raked", "garden.turned"] },
    "garden.wilted": { about: "note", data: { bed: { note: true } } },
  });
  assert.ok(!Object.hasOwn(JSON.parse(readFileSync("packages/sdk/offered.json", "utf8")), "signals"), "no bundled app sends one yet");
});

test("a name is used once, whether by a signal or by something else an app offers", () => {
  const offer = { id: "garden.wilted", permission: "notes.read" };
  assert.throws(() => offeredBy([app("garden", { offers: [offer], emits: [WILTED] })]), /Two offers have the name garden\.wilted/);
  assert.throws(() => offeredBy([garden(WILTED, { ...WILTED, id: "garden.dug", was: ["garden.wilted"] })]), /garden\.wilted/);
});

test("a signal is never taken back, renamed without its old name, or sent with less", () => {
  const before = offeredBy([garden(WILTED)]);
  const none = offeredBy([app("garden")]);
  assert.match(brokenPromises(before, none).join(), /garden\.wilted/);
  assert.match(brokenPromises(before, offeredBy([garden({ ...WILTED, id: "garden.drooped" })])).join(), /garden\.wilted .*was: \["garden\.wilted"\]/);
  assert.match(brokenPromises(before, offeredBy([garden({ ...WILTED, data: {} })])).join(), /garden\.wilted.*bed/);
  assert.match(brokenPromises(before, offeredBy([garden({ ...WILTED, data: { plot: "note" } })])).join(), /bed/);
  const renamed = offeredBy([garden({ ...WILTED, id: "garden.drooped", was: ["garden.wilted"] })]);
  assert.deepEqual(brokenPromises(before, renamed), []);
  assert.match(brokenPromises(renamed, offeredBy([garden({ ...WILTED, id: "garden.drooped" })])).join(), /garden\.wilted/, "the old name is kept for good");
  assert.deepEqual(brokenPromises(before, offeredBy([garden({ ...WILTED, data: { bed: "note", plot: "note" } })])), [], "more is welcome");
  assert.deepEqual(brokenPromises(none, before), [], "a first signal is welcome, next to a list from before there were any");
});

test("listening for a signal nobody sends is found before it ships", (t) => {
  const empty = mkdtempSync(join(tmpdir(), "signals-"));
  t.after(() => rmSync(empty, { recursive: true }));
  const offered = offeredBy([garden({ ...WILTED, was: ["garden.drooped"] })]);
  const problems = (...listens) => usesProblems(kitchen(...listens), empty, offered);
  assert.deepEqual(problems({ id: "garden.wilted" }), []);
  assert.deepEqual(problems({ id: "garden.drooped" }), [], "an old name still works");
  assert.equal(problems({ id: "garden.flooded" }).length, 1);
  assert.match(problems({ id: "garden.flooded" })[0], /kitchen .*garden\.flooded/);
  assert.equal(usesProblems(kitchen({ id: "garden.wilted" }), empty, offeredBy([])).length, 1, "a list with no signals in it");
});
