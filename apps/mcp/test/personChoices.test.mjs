// A person's own small choices in their own object (src/workspaceStore/personChoices.js) and over the access socket
// (src/workspaceStore/personTopics.js): carried over once from the control plane, changed here alone, answered to
// nobody else, and gone with the account. Fake ids only; node:sqlite stands in for a Durable Object's sql.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ACCESS_HOMES } from "../src/workspaceStore/access.js";
import { MAX_WORDS } from "../src/workspaceStore/personChoices.js";
import { PHONES_OPS } from "../src/workspaceStore/personPhones.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { servePersonCall } from "../src/workspaceStore/personServe.js";
import { personAccessTopics } from "../src/workspaceStore/personTopics.js";
import { decodeClientFrame, opFrame, subFrame } from "../../../packages/shared/src/accessFrames.cjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const NOW = 1_000_000;
const ALICE = { side: "person", userId: "uAlice", workspaceId: "wpA" };
const SPELLING = { enabled: false, language: "en-GB", showMarkdown: true, words: ["Kayode", "supa"], updatedAt: 500 };

function alice({ home = ACCESS_HOMES.OBJECT } = {}) {
  const person = personRows(durableSql());
  person.pin("uAlice");
  person.setHome(home);
  let told = 0;
  const { topics, ops } = personAccessTopics({ person }, { choiceKept: () => (told += 1), now: () => NOW });
  return { person, topics, ops, told: () => told, read: () => topics.choices.rows(ALICE).choices };
}
const refusal = (code) => (error) => error.code === code;

test("a choice nobody carried is left out, and one carried as null says the person never chose", { skip }, async () => {
  const { ops, read } = alice();
  assert.deepEqual(read(), {});
  assert.deepEqual(await ops.carry_choice(ALICE, { name: "appearance", value: { appearance: "dark", updatedAt: 400 } }), { carried: true });
  await ops.carry_choice(ALICE, { name: "telemetry", value: null });
  assert.deepEqual(read(), { appearance: { appearance: "dark", updatedAt: 400 }, telemetry: null });
});

test("a carry never lands over a choice already here, so a second device's old copy undoes nothing", { skip }, async () => {
  const { ops, read } = alice();
  await ops.carry_choice(ALICE, { name: "appearance", value: { appearance: "dark", updatedAt: 400 } });
  const at = await ops.set_choice(ALICE, { name: "appearance", value: { appearance: "light" } });
  assert.deepEqual(await ops.carry_choice(ALICE, { name: "appearance", value: { appearance: "dark", updatedAt: 400 } }), { carried: false });
  await ops.carry_choice(ALICE, { name: "appearance", value: null });
  assert.deepEqual(read().appearance, { appearance: "light", updatedAt: at });
});

test("a long word list comes in parts, and the spelling counts as carried only with the last", { skip }, async () => {
  const { ops, read } = alice();
  const part = (words, more) => ops.carry_choice(ALICE, { name: "spelling", value: { ...SPELLING, words, ...(more ? { more } : {}) } });
  await part(["Kayode", "not a word"], true);
  assert.deepEqual(read(), {});
  await assert.rejects(ops.learn_word(ALICE, { word: "zed" }), refusal("not_carried"));
  // Cut short and begun again: the same words again change nothing.
  await part(["Kayode"], true);
  await part(["supa"]);
  assert.deepEqual(read().spelling, SPELLING);
});

test("words are added once in any case and taken out, and part of the settings leaves the rest", { skip }, async () => {
  const { ops, read } = alice();
  await ops.carry_choice(ALICE, { name: "spelling", value: SPELLING });
  await ops.learn_word(ALICE, { word: " KAYODE " });
  await ops.learn_word(ALICE, { word: "o'clock" });
  await ops.forget_word(ALICE, { word: "SUPA" });
  await ops.set_choice(ALICE, { name: "spelling", value: { enabled: true } });
  const { updatedAt, ...kept } = read().spelling;
  assert.deepEqual(kept, { enabled: true, language: "en-GB", showMarkdown: true, words: ["Kayode", "o'clock"] });
  assert.ok(updatedAt > NOW);
  for (const word of ["two words", "<b>", "a".repeat(65), 7]) await assert.rejects(ops.learn_word(ALICE, { word }), refusal("bad_word"));
});

test("the dictionary has a ceiling", { skip }, () => {
  const { person } = alice();
  person.choices.carry("spelling", { ...SPELLING, words: [] }, NOW);
  const letters = (n) => [...String(n)].map((digit) => "abcdefghij"[Number(digit)]).join("");
  for (let n = 0; n < MAX_WORDS; n += 1) person.choices.learn(`w${letters(n)}`, NOW);
  assert.throws(() => person.choices.learn("another", NOW), refusal("dictionary_full"));
});

test("the week read only moves on, and nonsense is kept nowhere", { skip }, async () => {
  const { ops, read } = alice();
  await ops.carry_choice(ALICE, { name: "devlog", value: { week: 12, updatedAt: 0 } });
  await ops.set_choice(ALICE, { name: "devlog", value: { week: 9 } });
  assert.equal(read().devlog.week, 12);
  await ops.set_choice(ALICE, { name: "devlog", value: { week: 13 } });
  assert.equal(read().devlog.week, 13);
  const bad = [
    ["devlog", { week: 0 }], ["appearance", { appearance: "pink" }], ["telemetry", { crashReports: true }], ["spelling", { enabled: "yes" }],
    ["appearance", null], ["constructor", {}], ["notes", { body: "x" }],
  ];
  await ops.carry_choice(ALICE, { name: "spelling", value: null });
  for (const [name, value] of bad) await assert.rejects(ops.set_choice(ALICE, { name, value }), refusal("bad_choice"));
  await ops.set_choice(ALICE, { name: "appearance", value: { appearance: "dark", note: "kept nowhere" } });
  assert.deepEqual(Object.keys(read().appearance), ["appearance", "updatedAt"]);
});

test("every change is told to the person's other devices, and a refused one is not", { skip }, async () => {
  const { ops, told } = alice();
  await ops.set_choice(ALICE, { name: "appearance", value: { appearance: "dark" } });
  assert.equal(told(), 1);
  await assert.rejects(ops.set_choice(ALICE, { name: "appearance", value: {} }));
  assert.equal(told(), 1);
});

test("nobody else reads or changes them, and nothing is served before the object decides", { skip }, async () => {
  const { topics, ops, person } = alice();
  const writes = { carry_choice: { name: "appearance", value: null }, set_choice: { name: "appearance", value: { appearance: "dark" } }, learn_word: { word: "x" }, forget_word: { word: "x" } };
  for (const reader of [{ ...ALICE, userId: "uBob" }, { ...ALICE, side: "workspace" }]) {
    assert.throws(() => topics.choices.rows(reader), refusal("forbidden"));
    for (const [op, args] of Object.entries(writes)) await assert.rejects(ops[op](reader, args), refusal("forbidden"));
  }
  assert.deepEqual(person.choices.all(), {});
  const early = alice({ home: ACCESS_HOMES.CONVEX });
  assert.equal(early.topics.choices.served(), false);
  for (const [op, args] of Object.entries(writes)) await assert.rejects(early.ops[op](ALICE, args), refusal("not_served"));
});

test("they go with the account", { skip }, async () => {
  const { person } = alice();
  person.choices.carry("spelling", SPELLING, NOW);
  await servePersonCall({ person, rows: { pinWorkspace() {} } }, PHONES_OPS.SIGNED_OUT, { all: true, at: NOW });
  assert.deepEqual(person.choices.all(), {});
  person.choices.carry("spelling", null, NOW);
  person.choices.learn("fresh", NOW);
  assert.deepEqual(person.choices.all().spelling.words, ["fresh"]);
});

test("the socket takes the topic and its writes on the person's side only", () => {
  const ops = ["carry_choice", "set_choice", "learn_word", "forget_word"];
  assert.ok(decodeClientFrame("person", subFrame(["choices"])));
  assert.equal(decodeClientFrame("workspace", subFrame(["choices"])), null);
  for (const op of ops) {
    assert.ok(decodeClientFrame("person", opFrame("1", op, {})));
    assert.equal(decodeClientFrame("workspace", opFrame("1", op, {})), null);
  }
});
