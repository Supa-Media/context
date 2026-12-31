/**
 * The asks apps keep on their own notes (`src/apps/objectAsks.js`): which thread is whose, what may be closed, and that
 * nothing is special with no app registered. Meetings' made-up ask stands in for a second app. Fake values only.
 *
 * Sabotage: let a prefix match with no colon, two apps take one key, or `keptWhere` name what isn't kept → these fail.
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { appAsks } from "../src/apps/bindings/asks.js";
import { objectAsks } from "../src/apps/objectAsks.js";
import { projectAsks } from "../src/projects/object/projectAsks.js";

const meetings = { id: "meetings", threads: { rsvp: { says: ({ props }) => ({ request: `Come to ${props().title}?`, expects: "response" }) }, "minutes:": { kept: true } } };
const KEYS = ["assignee", "finished", "lifecycle:brief", "minutes:1", "lifecycle", "assignee:x", "cabc", "role", null];

/** The keys of doc rows `where` finds in a bot's queue, which holds one of each kind for every key. */
function keptIn({ keptWhere }) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE q (kind TEXT, thread_key TEXT)");
  const put = sql.prepare("INSERT INTO q VALUES (?, ?)");
  for (const key of KEYS) for (const kind of ["doc", "mail"]) put.run(kind, key);
  return sql.prepare(`SELECT kind, thread_key FROM q WHERE ${keptWhere}`).all().map((row) => ({ ...row }));
}

test("Projects' three threads are its own, and only a step is kept until a save", () => {
  assert.deepEqual(KEYS.filter((key) => appAsks.of(key) !== null), ["assignee", "finished", "lifecycle:brief"]);
  assert.deepEqual(KEYS.filter((key) => appAsks.of(key)?.kept), ["lifecycle:brief"]);
  assert.deepEqual(KEYS.filter((key) => appAsks.of(key)?.accepts), ["finished"]);
});

test("the rows a query keeps are the rows isKept says", () => {
  for (const apps of [[projectAsks], [projectAsks, meetings], [meetings], []]) {
    const asks = objectAsks(apps);
    const rows = KEYS.flatMap((thread_key) => ["doc", "mail"].map((kind) => ({ kind, thread_key })));
    assert.deepEqual(keptIn(asks), rows.filter(asks.isKept), JSON.stringify(apps.map((app) => app.id)));
  }
  assert.deepEqual(keptIn(objectAsks([projectAsks, meetings])).map((row) => row.thread_key), ["lifecycle:brief", "minutes:1"]);
});

test("a second app's asks are found beside Projects', and none is anybody's with no app", () => {
  const both = objectAsks([projectAsks, meetings]);
  assert.deepEqual(both.of("rsvp").says({ props: () => ({ title: "Planning" }) }), { request: "Come to Planning?", expects: "response" });
  assert.equal(both.of("finished").accepts, true);
  assert.deepEqual(KEYS.filter((key) => objectAsks([]).of(key) !== null), []);
});

test("one key is one app's, and a key is safe in a query", () => {
  assert.throws(() => objectAsks([projectAsks, { id: "copy", threads: { finished: {} } }]), /Two asks kept under finished/);
  for (const [key, ask] of [["x' OR 1", {}], ["a%:", { kept: true }], ["step", { kept: true }]]) assert.throws(() => objectAsks([{ id: "bad", threads: { [key]: ask } }]), /can't keep asks/);
});
