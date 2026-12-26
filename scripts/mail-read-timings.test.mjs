/** `mail-read-timings.mjs`: what it reads, and that nothing but numbers can leave it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ACTS, actOf, lineOf, readLines, stepOf, table, windowOf } from "./mail-read-timings.mjs";

const from = Date.parse("2026-12-23T03:30:00Z");
const event = (more = {}, at = from) => ({ timestamp: at, $metadata: { id: "e1" }, source: { event: "mail_notes", outcome: "served", ms: 120, parts: { object: 90, secret: 5 }, ...more } });

test("only numbers are kept of a line, and only of a mail read's", () => {
  assert.deepEqual(lineOf(event({ workspaceId: "w1", reason: "x", surface: "asks" })), { at: from, ms: 120, served: true, surface: "asks", parts: { object: 90 } });
  assert.deepEqual(lineOf({ ...event(), source: JSON.stringify(event({ surface: "projects/a.md" }).source) }), { at: from, ms: 120, served: true, surface: null, parts: { object: 90 } });
  assert.equal(lineOf(event({ event: "other" })), null);
  // The whole wait: who is asking and the store's open come before `ms` starts.
  assert.equal(lineOf(event({ parts: { session: 20, store: 180, object: 90 } })).ms, 320);
  assert.equal(lineOf(event({ ms: "<b>120</b>" })), null);
  assert.equal(lineOf({ timestamp: from, source: "not json" }), null);
});

test("each ten minutes has its own row, with the slow and the refused counted", () => {
  const stretch = { from, to: from + 20 * 60_000 };
  const lines = [event(), event({ ms: 4_000, surface: "team" }, from + 11 * 60_000), event({ ms: 30, outcome: "refused", parts: {} }, from + 12 * 60_000)].map(lineOf);
  const rows = table(lines, stretch).split("\n").slice(2);
  assert.equal(rows[0], "| 03:30 | 1 | 120 | 120 | 120 | 0 | 0 |");
  assert.equal(rows[1], "| 03:40 | 2 | 30 | 4000 | 4000 | 1 | 1 |");
  assert.equal(rows[2], "| all | 3 | 120 | 4000 | 4000 | 1 | 1 |");
  assert.equal(rows[3], "| team | 1 | 4000 | 4000 | 4000 | 1 | 0 |");
  assert.equal(rows[4], "| part: object | 2 | 90 | 90 | 90 | 0 |  |");
});

test("what a person did has a row of its own, and only the act's name and numbers are kept", () => {
  const act = (more = {}) => ({ timestamp: from, source: { event: "mail_act", act: "reply", status: 200, ms: 900, ...more } });
  assert.deepEqual(actOf(act({ path: "projects/a.md" })), { act: "reply", ms: 900, served: true, parts: {} });
  assert.deepEqual(actOf(act({ parts: { write: 700, open: "5", path: 3 } })).parts, { write: 700 });
  // The step-1 laps: the object's lookup on its own, and a write's second round when it met another's change (SUPA-430).
  assert.deepEqual(actOf(act({ parts: { query: 40, find: 12, write: 300, write_again: 280 } })).parts, { query: 40, find: 12, write: 300, write_again: 280 });
  assert.deepEqual(actOf({ ...act(), source: JSON.stringify(act({ status: 503 }).source) }), { act: "reply", ms: 900, served: false, parts: {} });
  for (const other of [event(), act({ act: "projects/a.md" }), act({ ms: "9" }), {}]) assert.equal(actOf(other), null);
  const rows = table([lineOf(event())], { from, to: from + 600_000 }, stepOf(10), [actOf(act()), actOf(act({ act: "seen", ms: 30 }))]).split("\n").slice(2);
  assert.deepEqual(rows.slice(2, 4), ["| act: reply | 1 | 900 | 900 | 900 | 0 | 0 |", "| act: seen | 1 | 30 | 30 | 30 | 0 | 0 |"]);
  const route = readFileSync(new URL("../apps/mcp/src/live/mailActRoute.js", import.meta.url), "utf8");
  assert.deepEqual([...JSON.parse(/MAIL_ACTS = (?:Object\.freeze\()?(\[[^\]]*\])/.exec(route)[1])].sort(), [...ACTS].sort());
});

test("a row can be one minute", () => {
  const rows = table([event(), event({ ms: 4_000 }, from + 60_000)].map(lineOf), { from, to: from + 120_000 }, stepOf(1)).split("\n").slice(2);
  assert.deepEqual(rows.slice(0, 2), ["| 03:30 | 1 | 120 | 120 | 120 | 0 | 0 |", "| 03:31 | 1 | 4000 | 4000 | 4000 | 1 | 0 |"]);
  for (const minutes of [0, 5, NaN]) assert.throws(() => stepOf(minutes));
});

test("the stretch is bounded", () => {
  const now = from + 3_600_000;
  assert.deepEqual(windowOf("2026-12-23T03:30:00Z", 30, now), { from, to: from + 1_800_000 });
  for (const [start, minutes] of [["yesterday", 30], ["2026-12-01T03:30:00Z", 30], ["2026-12-24T03:30:00Z", 30], ["2026-12-23T03:30:00Z", 5], ["2026-12-23T03:30:00Z", 9_999], ["2026-12-23T03:30:00Z", NaN]]) {
    assert.throws(() => windowOf(start, minutes, now));
  }
});

test("a refused query says its status and nothing of the answer", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ success: false, errors: [{ message: "token abc" }] }), { status: 403 });
  await assert.rejects(readLines({ from, to: from + 1, accountId: "a", token: "t", fetchImpl }), /^Error: Observability refused the query \(403\)$/);
});

test("a reply's steps have a row each under it", () => {
  const act = (parts) => actOf({ timestamp: from, source: { event: "mail_act", act: "reply", status: 200, ms: 900, parts } });
  const rows = table([], { from, to: from + 600_000 }, stepOf(10), [act({ write: 700, open: 20 }), act({ write: 100 })]).split("\n");
  assert.deepEqual(rows.filter((row) => row.startsWith("| act: reply,")), ["| act: reply, open | 1 | 20 | 20 | 20 | 0 |  |", "| act: reply, write | 2 | 100 | 700 | 700 | 0 |  |"]);
});
