/**
 * WHAT ONE SAVE OF `activity.md` WRITES TO THE HISTORY TABLE.
 *
 * D1 charges by the row written, and the mirror runs on every change in a
 * workspace. Each step here saves the file the way the gateway does and asks
 * two things: does the table say exactly what the file says, in its order, and
 * were only the rows that differ written?
 *
 * Fake paths and names only.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { sqliteClient } from "./treeFixtures.mjs";
import { MAX_ENTRIES, applyEntry } from "../../../packages/shared/src/activity.cjs";
import { ensureStatements, lineRow, listHistoryPage, mirrorStatements } from "../src/history/table.js";

const BASE = Date.parse("2026-09-01T00:00:00.000Z");
const MINUTE = 60_000;
const iso = (minute) => new Date(BASE + minute * MINUTE).toISOString();

/** A line of its own folder, so only a line meant to merge does. */
function line(minute, name, extra = {}) {
  return { at: iso(minute), kind: "added", paths: [`1-projects/${name}/a.md`], n: 1, vis: "team", by: "@kemi", via: "Claude", note: "words", ...extra };
}

/** `count` lines an hour apart, newest first, as the file keeps them. */
const linesOf = (count) => Array.from({ length: count }, (_, index) => line((count - 1 - index) * 60, `n${count - 1 - index}`));

/** Saves `entries` and answers how many rows of `history_events` were deleted and written. */
function save(client, entries) {
  const wrote = { deleted: 0, written: 0 };
  for (const { sql, params } of [...ensureStatements(), ...mirrorStatements(entries, { etag: "e", now: BASE })]) {
    const { changes } = client.db.prepare(sql).run(...params);
    if (/^\s*DELETE FROM history_events/.test(sql)) wrote.deleted += Number(changes);
    if (/^\s*INSERT INTO history_events/.test(sql)) wrote.written += Number(changes);
  }
  return wrote;
}

const facts = (row) => JSON.stringify([row.at, row.kind, row.paths, row.moves, row.n, row.by, row.via, row.team].map((value) => value ?? null));
const ofLine = (entry) => {
  const [, at, , kind, paths, moves, n, , by, via, , team] = lineRow(entry, { id: "x", source: "activity" });
  return facts({ at, kind, paths, moves, n, by, via, team });
};
const table = async (client) => (await listHistoryPage(client, { from: 0, to: BASE * 2 })).map(facts);

/** The table, read as a replay reads it, is `entries` in the file's order, then whatever `fallen` off its end. */
async function saysTheFile(client, entries, fallen = []) {
  assert.deepEqual(await table(client), [...entries, ...fallen].map(ofLine));
}

test("saving the same file again writes nothing", async () => {
  const client = sqliteClient();
  const file = linesOf(20);
  assert.deepEqual(save(client, file), { deleted: 0, written: 20 });
  assert.deepEqual(save(client, file), { deleted: 0, written: 0 });
  await saysTheFile(client, file);
});

test("a new line in a short file is the one row written", async () => {
  const client = sqliteClient();
  const file = linesOf(20);
  save(client, file);
  const next = applyEntry(file, line(5_000, "new"));
  assert.equal(next.length, 21);
  assert.deepEqual(save(client, next), { deleted: 0, written: 1 });
  await saysTheFile(client, next);
});

test("a merged line replaces its old row and touches no other", async () => {
  const client = sqliteClient();
  const file = applyEntry(linesOf(20), line(5_000, "busy"));
  save(client, file);
  const next = applyEntry(file, line(5_010, "busy", { kind: "revised", paths: ["1-projects/busy/b.md"] }));
  assert.equal(next.length, 21, "merged, not added");
  assert.deepEqual(save(client, next), { deleted: 1, written: 1 });
  await saysTheFile(client, next);
});

test("a short file whose oldest line merges forward leaves no copy of it behind", async () => {
  const client = sqliteClient();
  const file = [line(10, "b"), line(0, "a")];
  save(client, file);
  const next = applyEntry(file, line(20, "a", { kind: "revised", paths: ["1-projects/a/c.md"] }));
  assert.deepEqual(save(client, next), { deleted: 1, written: 1 });
  await saysTheFile(client, next);
});

test("a full file: one row for a new line, and the line pushed off the end stays", async () => {
  const client = sqliteClient();
  const file = linesOf(MAX_ENTRIES);
  save(client, file);
  const next = applyEntry(file, line(90_000, "new"));
  assert.equal(next.length, MAX_ENTRIES);
  assert.deepEqual(save(client, next), { deleted: 0, written: 1 });
  await saysTheFile(client, next, [file.at(-1)]);
});

test("a line whose words changed in place is written again under its own id", async () => {
  const client = sqliteClient();
  const file = linesOf(20);
  save(client, file);
  const next = file.map((entry, index) => (index === 7 ? { ...entry, vis: "private", by: null } : entry));
  assert.deepEqual(save(client, next), { deleted: 0, written: 1 });
  await saysTheFile(client, next);
});

test("lines of one time are each a row, in the file's order, whatever arrives after them", async () => {
  const client = sqliteClient();
  // Twelve, because ids sort as text and a tenth would otherwise sort under a second.
  const tied = Array.from({ length: 12 }, (_, index) => line(5_000, `tied${11 - index}`));
  const file = [...tied, ...linesOf(5)];
  save(client, file);
  await saysTheFile(client, file);

  const another = [line(5_000, "tied12"), ...file];
  assert.deepEqual(save(client, another), { deleted: 0, written: 1 });
  await saysTheFile(client, another);

  const later = [line(5_001, "later"), ...another];
  assert.deepEqual(save(client, later), { deleted: 0, written: 1 });
  await saysTheFile(client, later);
});

test("two lines of one time at the end of a full file: the table is the file as one drops off, then both", async () => {
  const client = sqliteClient();
  const rest = linesOf(MAX_ENTRIES - 2).map((entry) => ({ ...entry, at: new Date(Date.parse(entry.at) + MINUTE).toISOString() }));
  const file = [...rest, line(0, "second"), line(0, "first")];
  save(client, file);
  await saysTheFile(client, file);
  // While the file still holds a line of that time, its rows of that time are the file's.
  const one = applyEntry(file, line(90_000, "new1"));
  save(client, one);
  await saysTheFile(client, one);
  const two = applyEntry(one, line(91_000, "new2"));
  assert.deepEqual(save(client, two), { deleted: 0, written: 1 });
  await saysTheFile(client, two, [one.at(-1)]);
});

test("rows from when an id held a position are replaced once, with no copy and no gap", async () => {
  const client = sqliteClient();
  const file = linesOf(MAX_ENTRIES);
  const fallen = [line(-60, "older1"), line(-120, "older2")];
  save(client, []);
  const insert = client.db.prepare(
    "INSERT INTO history_events (id, at, source, kind, paths, moves, n, tool, by, via, agent, team) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  [...file, ...fallen].forEach((entry, index) => {
    insert.run(...lineRow(entry, { id: `activity:${entry.at}:${Math.min(index, MAX_ENTRIES - 1)}`, source: "activity" }));
  });
  assert.deepEqual(save(client, file), { deleted: MAX_ENTRIES, written: MAX_ENTRIES }, "the one rewrite, which every save used to be");
  await saysTheFile(client, file, fallen);
  const next = applyEntry(file, line(90_000, "new"));
  assert.deepEqual(save(client, next), { deleted: 0, written: 1 });
  await saysTheFile(client, next, [file.at(-1), ...fallen]);
});

test("an empty file deletes nothing", async () => {
  const client = sqliteClient();
  const file = linesOf(3);
  save(client, file);
  assert.deepEqual(save(client, []), { deleted: 0, written: 0 });
  await saysTheFile(client, file);
});
