// The names of an index, each once (`src/workspaceStore/namesOnce.js`), and the lists that read one bot's rows by them.
//
// Sabotage, confirmed (applied, run, named case failing, reverted): `where` left out of the step → "each name once" fails; the fold left out of `sentBy` → "however its name was written" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { askStates } from "../src/workspaceStore/askStates.js";
import { namesOnce } from "../src/workspaceStore/namesOnce.js";
import { durableSqlite } from "./durableSqlite.mjs";

test("each name once, in order, and only the ones a kept row has", () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE waits (name TEXT, live INTEGER)");
  sql.exec("CREATE INDEX waits_live ON waits (name) WHERE live = 1");
  const asked = { table: "waits", column: "name", index: "waits_live", where: "live = 1" };
  assert.deepEqual(namesOnce(sql, asked), [], "an empty table");
  for (const [name, live] of [["birch", 1], ["atlas", 1], ["birch", 1], ["cedar", 0], [null, 1], ["", 1], ["@nora", 1]]) sql.exec("INSERT INTO waits VALUES (?, ?)", name, live);
  assert.deepEqual(namesOnce(sql, asked), ["", "@nora", "atlas", "birch"]);
});

test("a bot's sent asks are found however its name was written, and another's never", () => {
  const { sql } = durableSqlite();
  const states = askStates(sql, { now: () => 100 });
  const sent = (from, thread, at) => states.sent({ bot: "worker", noteId: "n1", note: "a/mail/x.md", thread, from, at, due: 50 });
  sent("Tex Worker", "t1", 3);
  sent("tex-worker", "t2", 1);
  sent("tex-workers", "t3", 2);
  sent(null, "t4", 4);
  assert.deepEqual(states.sentBy("tex-worker", () => true, 100).map(({ thread }) => thread), ["t2", "t1"], "the oldest first");
  assert.deepEqual(states.sentBy("tex-workers", () => true, 100).map(({ thread }) => thread), ["t3"]);
});
