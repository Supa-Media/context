/**
 * Agent mail v2, change 7's send-time warning (piece B follow-up): a line to a bot that nothing will wake says so,
 * from the bot's card (`botPresence.cjs`: runtime, `checks_every:`, `paused:`, three missed checks is offline).
 *
 * ## Sabotage record
 *
 * Treating a webhook bot as unwakeable when offline failed "a webhook bot is always woken". Dropping the paused case
 * failed "a paused, offline or never-checked loop bot can't be woken". Reading the card's cadence as 5 always failed
 * "the object reads runtime, cadence and presence from the card".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readersLine, unwakeable } from "../src/tools/notes/mailReaders.js";
import { readersOf } from "../src/workspaceStore/mailReaders.js";

const NOW = Date.parse("2026-12-06T02:00:00.000Z");
const MIN = 60_000;

test("a paused, offline or never-checked loop bot can't be woken", () => {
  assert.equal(unwakeable({ kind: "bot", runtime: "loop", presence: "paused" }), "it is paused");
  assert.equal(unwakeable({ kind: "bot", runtime: "runner", presence: "offline" }), "it is offline (three checks missed)");
  assert.equal(unwakeable({ kind: "bot", runtime: "loop", presence: "never" }), "it has never checked in");
  assert.equal(unwakeable({ kind: "bot", runtime: "loop", presence: "online" }), null);
  assert.equal(unwakeable({ kind: "bot" }), null, "an object that said nothing about presence is not guessed at");
  assert.equal(unwakeable({ kind: "person", presence: "never" }), null);
});

test("a webhook bot is always woken", () => {
  for (const presence of ["online", "offline", "never", "paused"]) assert.equal(unwakeable({ kind: "bot", runtime: "webhook", presence }), null, presence);
});

test("the sender is told how each reader wakes, and when nobody told can be", async () => {
  const readers = {
    tally: { name: "tally", kind: "bot", sees: true, runtime: "loop", checksEvery: 15, presence: "online", lastCheck: NOW - 4 * MIN },
    pager: { name: "pager", kind: "bot", sees: true, runtime: "webhook", checksEvery: 5, presence: "offline", lastCheck: NOW - 120 * MIN },
    sleepy: { name: "sleepy", kind: "bot", sees: true, runtime: "loop", checksEvery: 5, presence: "paused", lastCheck: NOW - 600 * MIN },
    fresh: { name: "fresh", kind: "bot", sees: true, runtime: "loop", checksEvery: 60, presence: "never", lastCheck: null },
  };
  const readersOfNames = async (names) => names.map((name) => readers[name]);
  const line = (to) => readersLine({ to, root: null, events: [], from: "nora-bot", readersOf: readersOfNames, now: NOW });
  assert.equal(await line("tally"), "told: tally (checks every 15 min, last checked in 4 min ago)");
  assert.equal(await line("pager"), "told: pager (Context calls its webhook, last checked in 2 h ago)");
  assert.equal(
    await line("sleepy"),
    "told: sleepy (NOTHING WILL WAKE IT: it is paused, so it sees this only when someone starts it, last checked in 10 h ago). Nobody told can be woken: name a reader that checks in, or tell its person",
  );
  assert.match(await line("fresh"), /^told: fresh \(NOTHING WILL WAKE IT: it has never checked in, so it sees this only when someone starts it\)\. Nobody told/);
});

test("the object reads runtime, cadence and presence from the card", () => {
  // Each card has a path of its own: a readers ask names a card only where the asking reader may open it.
  const card = (slug, props) => [slug, { path: `areas/x/people/bots/${slug}/about.md`, slug, props: { belongs_to: "@nora", ...props } }];
  const cards = new Map([
    card("tally", { holder: "Tally", checks_every: "15 min" }),
    card("pager", { holder: "Pager", reach: "webhook" }),
    card("sleepy", { holder: "Sleepy", paused: "true" }),
  ]);
  const checks = { tally: NOW - 50 * MIN, pager: NOW - 2 * MIN };
  const store = {
    areaRoutines: { bots: { cardOfMail: (name) => cards.get(name) ?? null }, inbox: { lastCheck: (bot) => checks[bot] ?? null } },
    commentPings: { userOf: () => null },
    handles: { get: () => null },
    members: { getMeta: () => null },
  };
  const [tally, pager, sleepy] = readersOf(store, { row: { path: "areas/x/mail/nora.md" } }, ["tally", "pager", "sleepy"], () => true, NOW).readers;
  assert.deepEqual([tally.runtime, tally.checksEvery, tally.presence], ["loop", 15, "offline"], "50 min is three missed 15-minute checks");
  assert.deepEqual([pager.runtime, pager.checksEvery, pager.presence], ["webhook", 5, "online"]);
  assert.equal(sleepy.presence, "paused");
});
