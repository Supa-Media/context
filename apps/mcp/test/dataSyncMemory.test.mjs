/**
 * What keeps the hourly sync alive when a source grows too large (2026-12-24: GitHub's three sheets ran @supa's sync
 * object out of memory; the platform gave up on the alarm, and nothing there synced again, mail included).
 *
 * SABOTAGE (each run once, each fails here):
 * 1. `parseSheetInPieces` cutting at a line's end without asking the parser whether a quote is open:
 *    "a sheet parsed in pieces is the same sheet" fails.
 * 2. `thinRuns` cutting the oldest rows whatever their workflow: "a full sheet of runs" fails.
 * 3. The alarm set only at the end of `alarm()`: "a run that takes the object down" fails.
 * 4. No `deaths` kept: "a run that takes the object down" fails.
 * 5. No `ensureAlarm` in `status`: "a lost schedule starts again" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

import { RUNS_KEPT, thinRuns } from "../src/data/connect/github.js";
import { parseSheetInPieces } from "../src/data/sync/runParts.js";
import { DEATHS_PASSED, SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";
import { skip, NOW, world, send, status, dataObject } from "./dataSyncWorld.mjs";

test("a sheet parsed in pieces is the same sheet, wherever its quotes and line ends fall", () => {
  const cells = ["plain", "", "a,b", 'say "hi"', "two\nlines", "\n\n\n", '"', "é😀", " spaced "];
  const columns = [{ name: "id", type: "text" }, { name: "words, all", type: "text" }, { name: "note", type: "text" }];
  for (const eol of ["\n", "\r\n"]) {
    const rows = Array.from({ length: 40_000 }, (_, n) => ({ id: String(n), "words, all": cells[n % cells.length], note: cells[(n * 7 + 3) % cells.length] }));
    const text = serializeSheet({ columns, rows }).replaceAll("\n", eol);
    assert.ok(text.length > 2 * 256 * 1024, "more than one piece");
    const whole = parseSheet(text);
    const pieced = parseSheetInPieces(text);
    assert.deepEqual(pieced.columns, whole.columns);
    assert.deepEqual(pieced.rows, whole.rows);
    assert.equal(pieced.errors.length, whole.errors.length);
  }
  const wide = `id,words\n${"1,x\n".repeat(100_000).slice(0, 199_996)}2,x,extra\n${"3,y\n".repeat(20_000)}`;
  assert.equal(parseSheetInPieces(wide).errors.some((error) => error.lossy), parseSheet(wide).errors.some((error) => error.lossy));
  assert.equal(parseSheetInPieces(`id\n${"x\n".repeat(200_000)}`).tooLarge, true);
  assert.equal(parseSheetInPieces("").rows.length, 0);
});

test("a full sheet of runs keeps every deploy and every quiet workflow, and the busiest give up their oldest", () => {
  const run = (n, workflow, deploy = "") => ({ id: String(n), repo: "supa/app", workflow, deploy });
  const rows = Array.from({ length: 30_000 }, (_, n) => run(n, n % 100 === 0 ? "CI" : n % 50 === 1 ? "Deploy worker" : n % 3 === 0 ? "Busy" : "Busier", n % 50 === 1 ? "yes" : ""));
  rows[0] = run(0, "Deploy to Production");
  const kept = thinRuns(rows);
  const count = (list, name) => list.filter((row) => row.workflow === name).length;
  assert.ok(kept.length <= RUNS_KEPT && kept.length > RUNS_KEPT - 10, String(kept.length));
  for (const name of ["CI", "Deploy worker", "Deploy to Production"]) assert.equal(count(kept, name), count(rows, name), name);
  assert.ok(count(kept, "Busier") < count(rows, "Busier"));
  assert.deepEqual(kept.filter((row) => row.workflow === "Busier"), rows.filter((row) => row.workflow === "Busier").slice(-count(kept, "Busier")), "the newest stay, in order");
  assert.equal(thinRuns(rows.slice(0, RUNS_KEPT)).length, RUNS_KEPT, "one with room is left alone");
});

// SABOTAGE: drop the blank first line's own branch → no columns; try each next line end in turn → over a minute.
test("a sheet edited by hand parses in pieces too: a blank first line, and a quote never closed", () => {
  const body = "id,words\n" + "1,some words\n".repeat(30_000);
  for (const text of [`\n${body}`, `\r\n${body}`]) assert.ok(isDeepStrictEqual(parseSheetInPieces(text), parseSheet(text)), "the same sheet");
  const open = `${body}2,"never closed\n${"3,more\n".repeat(200_000)}`;
  const began = performance.now();
  const pieced = parseSheetInPieces(open);
  assert.ok(performance.now() - began < 10_000, "a few reads of the text");
  assert.ok(isDeepStrictEqual(pieced.rows, parseSheet(open).rows), "the same rows");
  assert.ok(pieced.errors.some(({ message }) => message.includes("never closed")));
});

/** Alice's workspace with its two url sources armed; a run of `state.dies` never finishes, as one out of memory. */
async function twoSources() {
  const w = await world();
  const { alice } = w;
  for (const about of ["data/status/about.md", "data/private-feed/about.md"]) assert.equal((await send(w, alice, { workspaceId: alice.pwid, op: "arm", about })).status, 200);
  const object = dataObject(w, alice.pwid);
  const [first, second] = Object.keys(object.storage.map.get("sources"));
  const state = { dies: first, ran: [] };
  const runOne = object.instance.runOne.bind(object.instance);
  object.instance.runOne = async (workspaceId, source, now) => {
    state.ran.push(source.noteId);
    if (source.noteId === state.dies) throw new Error("the object is gone");
    return await runOne(workspaceId, source, now);
  };
  return { w, alice, object, first, second, state };
}

test("a run that takes the object down leaves the next hour set, and the other sources still run", { skip }, async () => {
  const { object, first, second, state } = await twoSources();
  object.storage.alarm = null;
  const lost = async () => {
    state.ran = [];
    await assert.rejects(object.instance.alarm());
  };
  await lost();
  assert.deepEqual(state.ran, [first]);
  assert.ok(object.storage.alarm >= NOW + SYNC_EVERY_MS, "the next hour is set though this run never ended");
  await lost();
  assert.deepEqual(state.ran, [second, first], "the one that died goes last");
  assert.equal(DEATHS_PASSED, 2);
  state.ran = [];
  await object.instance.alarm();
  assert.deepEqual(state.ran, [second], "and is passed over once it has died twice");
  assert.match(object.storage.map.get("sources")[first].last.said, /stopped before it could finish/);
  state.dies = null;
  state.ran = [];
  await object.instance.alarm();
  assert.deepEqual(state.ran, [first, second], "the next hour tries it again, in its own place");
  assert.equal(object.storage.map.get("sources")[first].last.outcome, "ok");
  assert.deepEqual(object.storage.map.get("deaths"), {});
});

test("a lost schedule starts again when a source's status is read", { skip }, async () => {
  const { w, alice, object } = await twoSources();
  object.storage.alarm = null;
  const answer = await status(w, alice);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.ok(object.storage.alarm > 0);
});
