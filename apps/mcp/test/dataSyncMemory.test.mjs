/**
 * What keeps the hourly sync alive when a source grows too large (2026-12-24: GitHub's three sheets ran @supa's sync
 * object out of memory; the platform gave up on the alarm, and nothing there synced again, mail included).
 *
 * SABOTAGE (each run once, each fails here):
 * 1. `rowEnd` cutting at a line's end though a quote is open: "a sheet parsed in pieces is the same sheet" fails.
 * 2. `thinRuns` cutting the oldest rows whatever their workflow: "a full sheet of runs" fails.
 * 3. The alarm set only at the end of `alarm()`: "a run that takes the object down" fails.
 * 4. No `deaths` kept: "a run that takes the object down" fails.
 * 5. No `ensureAlarm` in `status`: "a lost schedule starts again" fails.
 * 6. `parseSheetInPieces` taking the first line as the header though it is blank: "a large sheet that starts with a
 *    blank line keeps every row" fails (12,000 rows became the one just fetched, 2026-12-25).
 * 7. `readSheet` passing on text that parses to no columns: "text with no header is never written over" fails.
 * 8. `rowEnd` parsing again at every line end to ask whether a quote is open: "long quoted cells" fails.
 * 9. `rowEnd` passing over a line that ends in `\r` alone, or `head` without its `"\n"`: "a header with an odd line
 *    end" fails (rows beside the header were read again with every piece, Bug Basher and Workhorse, 2026-12-25).
 * 10. `rowEnd` opening a quote in the middle of a cell, or not again after `""`: "any quotes at all" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { RUNS_KEPT, thinRuns } from "../src/data/connect/github.js";
import { parseSheetInPieces } from "../src/data/sync/runParts.js";
import { DEATHS_PASSED, SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";
import { skip, NOW, world, send, status, dataObject, arm, sheetOf } from "./dataSyncWorld.mjs";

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

test("any quotes at all, closed or not, parse in pieces as they do whole", () => {
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const bits = ["words ".repeat(12), '"', '""', '"a\nb"', ",", "\n", "\r\n", "\r", "a", "é😀", " ", '","', 'x"y'];
  for (let round = 0; round < 8; round += 1) {
    // Now and then the quotes are left as they fall; otherwise each line's are closed, so pieces end all through it.
    const line = () => { const made = Array.from({ length: 1 + next(8) }, () => bits[next(bits.length)]).join(""); return parseSheet(`a\n${made}`).errors.some(({ message }) => /never closed/.test(message)) ? `${made}"` : made; };
    const loose = round % 3 === 0;
    const some = Array.from({ length: 900 }, () => (loose ? bits[next(bits.length)] : `${line()}\n`)).join("");
    const text = `${["", "\n", "\ufeff", '"a\nb",'][round % 4]}one,two,three\n${some.repeat(Math.ceil((600 * 1024) / some.length))}`;
    const whole = parseSheet(text);
    assert.ok(!whole.tooLarge && (loose || whole.rows.length > 2_000), `round ${round} is read, in many rows`);
    const pieced = parseSheetInPieces(text);
    assert.ok(JSON.stringify([pieced.columns, pieced.rows, pieced.tooLarge]) === JSON.stringify([whole.columns, whole.rows, whole.tooLarge]), `round ${round}`);
    assert.equal(pieced.errors.some((error) => error.lossy), whole.errors.some((error) => error.lossy), `round ${round}`);
  }
});

test("a header with an odd line end or start is read once, and a file of blank lines quickly", () => {
  const rows = (eol) => Array.from({ length: 12_000 }, (_, n) => `${n},${"words ".repeat(8)}${eol}`).join("");
  for (const start of ["id,words\r", "\r\rid,words\r", '\n\ufeff"id",words\n', "\ufeff\nid,words\r\n", '\ufeff""\r\n""\nid,words\r', '"id\r",words\r'])
    for (const eol of ["\n", "\r\n", "\r"]) {
      const text = `${start}first,row\n${rows(eol)}`;
      const whole = parseSheet(text);
      const pieced = parseSheetInPieces(text);
      assert.equal(pieced.rows.length, 12_001, JSON.stringify(start + eol));
      assert.ok(JSON.stringify([pieced.columns, pieced.rows]) === JSON.stringify([whole.columns, whole.rows]), JSON.stringify(start + eol));
    }
  const from = process.cpuUsage().user;
  assert.deepEqual(parseSheetInPieces("\n".repeat(2_000_000)).columns, []);
  assert.ok((process.cpuUsage().user - from) / 1000 < 3_000, "2 MB of blank lines");
});

test("long quoted cells, or a quote never closed, take no longer to read in pieces", () => {
  const long = `"${"a line of words\n".repeat(100)}"`;
  const cells = `id,words\n${Array.from({ length: 1_200 }, (_, n) => `${n},${long}\n`).join("")}`;
  const open = `id,words\n1,"${"a line of words\n".repeat(60_000)}`;
  for (const text of [cells, open]) {
    const took = (parse) => { const from = process.cpuUsage(); parse(text); const { user, system } = process.cpuUsage(from); return (user + system) / 1000; };
    const whole = took(parseSheet);
    const pieced = took(parseSheetInPieces);
    assert.ok(pieced < whole * 10 + 500, `${pieced} ms in pieces, ${whole} ms whole`);
  }
});

test("a large sheet that starts with a blank line keeps every row through a sync", { skip }, async () => {
  const w = await world();
  const { alice } = w;
  const key = `files/${alice.ids.sheet}.csv`;
  assert.equal((await arm(w, alice)).status, 200);
  const fetched = parseSheet(await sheetOf(alice));
  assert.ok(fetched.rows.length > 0, "the source has rows of its own");
  const old = Array.from({ length: 12_000 }, (_, n) => Object.fromEntries(fetched.columns.map((column, at) => [column.name, at === 0 ? `old-${n}` : (fetched.rows[0][column.name] || "x").padEnd(column.type === "text" ? 30 : 0, "x")])));
  const text = serializeSheet({ columns: fetched.columns, rows: old });
  assert.ok(text.length > 256 * 1024, "more than one piece");
  for (const start of ["\n", "\r\n", "\n\n", "\ufeff\n", '""\n']) {
    // Compared as text: a failed deepEqual of 12,000 rows takes minutes and gigabytes to print.
    assert.ok(JSON.stringify(parseSheetInPieces(start + text).rows) === JSON.stringify(parseSheet(start + text).rows), JSON.stringify(start));
    await alice.bucket.put(key, start + text);
    await dataObject(w, alice.pwid).instance.alarm();
    const after = parseSheet(await sheetOf(alice));
    assert.equal(after.rows.length, old.length + fetched.rows.length, JSON.stringify(start));
    assert.equal(after.rows.filter((row) => row[fetched.columns[0].name].startsWith("old-")).length, old.length);
  }
});

test("text with no header is never written over", { skip }, async () => {
  const w = await world();
  const { alice } = w;
  assert.equal((await arm(w, alice)).status, 200);
  await alice.bucket.put(`files/${alice.ids.sheet}.csv`, '""\n""\n');
  await dataObject(w, alice.pwid).instance.alarm();
  assert.equal(await sheetOf(alice), '""\n""\n');
  const [source] = Object.values(dataObject(w, alice.pwid).storage.map.get("sources"));
  assert.equal(source.last.outcome, "failed");
  assert.match(source.last.said, /Nothing was written: .*no header/);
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
