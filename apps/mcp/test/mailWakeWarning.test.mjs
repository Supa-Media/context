/**
 * Agent mail v2, change 7's send-time warning (piece B follow-up): a line to a bot that nothing will wake says so,
 * from the bot's card (`botPresence.cjs`: runtime, `checks_every:`, `paused:`, three missed checks is offline).
 *
 * ## Sabotage record
 *
 * Treating a webhook bot as unwakeable when offline failed "a webhook bot is always woken". Dropping the paused case
 * failed "a paused, offline or never-checked loop bot can't be woken". Reading the card's cadence as 5 always failed
 * "the object reads runtime, cadence and presence from the card". Reading a bot Context runs as a loop bot, or its private
 * card as readable, failed "a bot Context runs is woken by its mail, unless its card is private".
 *
 * Ignoring `texStarted` failed "a line to tex that started no run says so, and names the position as the way to reach
 * it"; not passing it in `tools/notes/mail.js` failed "Tex sends without joining and keeps a mailbox" in `noteMail.test.mjs`.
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

test("a bot on Tex's system is handed its messages, so only a pause stops it", async () => {
  const card = (props = {}) => ({ slug: "ledger", props: { holder: "Ledger", mail_name: "ledger", belongs_to: "@nora", system: "tex", harness: "pi", ...props } });
  const told = async (props) => {
    const store = { areaRoutines: { bots: { cardOfMail: () => card(props) }, inbox: { lastCheck: () => null } }, commentPings: { userOf: () => null }, handles: { get: () => null }, members: { getMeta: () => null } };
    const [reader] = readersOf(store, { row: { path: "areas/x/mail/nora.md" } }, ["ledger"], NOW).readers;
    return await readersLine({ to: "ledger", root: null, events: [], from: "nora-bot", readersOf: async () => [{ ...reader, sees: true }], now: NOW });
  };
  assert.equal(await told(), "told: ledger (Context wakes it)");
  assert.match(await told({ paused: "true" }), /NOTHING WILL WAKE IT: it is paused/);
  for (const props of [{ system: "runner" }, { harness: "claude-code" }]) assert.match(await told(props), /NOTHING WILL WAKE IT: it has never checked in/, "not Tex's to wake");
});

test("a bot Context runs is woken by its mail, unless its card is private", async () => {
  const path = "bots/nora/ledger/about.md";
  const told = async (props, visibility) => {
    const rules = () => ({ folders: [], notes: visibility === null ? [] : [{ path, visibility }] });
    const card = { slug: "ledger", path, props: { holder: "Ledger", mail_name: "ledger", belongs_to: "@nora", ...props } };
    const store = { areaRoutines: { bots: { cardOfMail: () => card }, inbox: { lastCheck: () => null } }, rows: { home: () => "object", rules }, commentPings: { userOf: () => null }, handles: { get: () => null }, members: { getMeta: () => null } };
    const [reader] = readersOf(store, { row: { path: "areas/x/mail/nora.md" } }, ["ledger"], NOW).readers;
    return await readersLine({ to: "ledger", root: null, events: [], from: "nora-bot", readersOf: async () => [{ ...reader, sees: true }], now: NOW });
  };
  const computer = { runs_on: "computer", computer: "any", harness: "claude-code" };
  for (const props of [computer, { runs_on: "cloudflare", harness: "claude-code" }, { system: "tex", harness: "pi" }]) {
    assert.match(await told(props, "team"), /^told: ledger \(Context wakes it/);
    assert.match(await told(props, "group-ops"), /^told: ledger \(Context wakes it/, "shared with a group its person may be in: not guessed at");
    assert.match(await told(props, "private"), /NOTHING WILL WAKE IT: its card is private/);
    assert.match(await told(props, null), /NOTHING WILL WAKE IT: its card is private/, "no rule is private");
    assert.match(await told({ ...props, paused: "true" }, "private"), /NOTHING WILL WAKE IT: it is paused/);
  }
  assert.doesNotMatch(await told({}, "private"), /card is private/, "a bot that runs itself reads with its own connection");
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
  const cards = new Map([
    ["tally", { slug: "tally", props: { holder: "Tally", belongs_to: "@nora", checks_every: "15 min" } }],
    ["pager", { slug: "pager", props: { holder: "Pager", belongs_to: "@nora", reach: "webhook" } }],
    ["sleepy", { slug: "sleepy", props: { holder: "Sleepy", belongs_to: "@nora", paused: "true" } }],
  ]);
  const checks = { tally: NOW - 50 * MIN, pager: NOW - 2 * MIN };
  const store = {
    areaRoutines: { bots: { cardOfMail: (name) => cards.get(name) ?? null }, inbox: { lastCheck: (bot) => checks[bot] ?? null } },
    commentPings: { userOf: () => null },
    handles: { get: () => null },
    members: { getMeta: () => null },
  };
  const [tally, pager, sleepy] = readersOf(store, { row: { path: "areas/x/mail/nora.md" } }, ["tally", "pager", "sleepy"], NOW).readers;
  assert.deepEqual([tally.runtime, tally.checksEvery, tally.presence], ["loop", 15, "offline"], "50 min is three missed 15-minute checks");
  assert.deepEqual([pager.runtime, pager.checksEvery, pager.presence], ["webhook", 15, "online"], "no checks_every: the 15-minute default");
  assert.equal(sleepy.presence, "paused");
});

test("a line to tex that started no run says so, and names the position as the way to reach it", async () => {
  const told = (fields) => readersLine({ to: "tex", root: null, events: [], from: "tally", readersOf: async () => null, now: NOW, ...fields });
  const missed = await told({ texStarted: false });
  assert.match(missed, /^told: nobody\. NOTHING STARTED TEX/);
  assert.match(missed, /role:<pos-N>/);
  assert.equal(await told({ texStarted: true }), "told: tex");
  assert.equal(await told({ to: "tally", from: "nora-bot", texStarted: false }), "told: tally", "only a line to tex");
});
