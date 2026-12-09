/**
 * A bot's card facts and presence (agent mail v2, change 7; approved by Seyi, 2026-12-05): runtime, cadence, same-owner
 * backup, and online / offline / paused from its check-ins (`packages/shared/src/botPresence.cjs`).
 *
 * ## Sabotage record
 *
 * Making offline two missed checks failed "three missed checks is offline, two is not". Dropping the paused check from
 * `presenceOf` failed "a paused bot is paused, never offline". Letting `backupOf` take any bot of the name failed "a
 * backup is the same owner's bot, never another person's".
 */

import test from "node:test";
import assert from "node:assert/strict";
import botPresence from "../../../packages/shared/src/botPresence.cjs";
import botFolders from "../../../packages/shared/src/botFolders.cjs";

const { backupOf, botRuntime, checkMinutes, isPaused, presenceOf, wakeWords, offlineAfterMs } = botPresence;
const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 6, 6, 0);

test("runtime: the card's word, else webhook for a webhook bot and loop for any other (cloud agents are loop)", () => {
  assert.equal(botRuntime({ runtime: "runner" }, "mail"), "runner");
  assert.equal(botRuntime({ runtime: "Local runner" }, "mail"), "runner");
  assert.equal(botRuntime({ runtime: "cloud" }, "webhook"), "loop");
  assert.equal(botRuntime({}, "webhook"), "webhook");
  assert.equal(botRuntime({}, "mail"), "loop");
  assert.equal(botRuntime({ runtime: "nonsense" }, "mail"), "loop");
});

test("cadence: checks_every in minutes or hours, 15 with none or words that aren't a time", () => {
  assert.equal(checkMinutes({}), 15);
  assert.equal(checkMinutes({ checks_every: 15 }), 15);
  assert.equal(checkMinutes({ checks_every: "15 min" }), 15);
  assert.equal(checkMinutes({ checks_every: "15m" }), 15);
  assert.equal(checkMinutes({ checks_every: "1 h" }), 60);
  assert.equal(checkMinutes({ checks_every: "hourly" }), 60);
  assert.equal(checkMinutes({ checks_every: "often" }), 15);
  assert.equal(checkMinutes({ checks_every: "0" }), 15);
  assert.equal(checkMinutes({ checks_every: "100 h" }), 24 * 60);
  assert.equal(wakeWords("loop", 15), "Checks its mail every 15 min");
  assert.equal(wakeWords("webhook", 5), "Context calls its webhook");
  assert.equal(offlineAfterMs(15), 45 * MIN);
});

test("three missed checks is offline, two is not; never checked is never", () => {
  assert.deepEqual(presenceOf({ props: {}, checkedAt: NOW - 4 * MIN, now: NOW }), { state: "online", missed: 0, lastAt: NOW - 4 * MIN });
  // The default cadence is the bots' 15-minute check-in SLO (Dev2, 2026-12-08), so a card with none reads offline at 45.
  assert.equal(presenceOf({ props: {}, checkedAt: NOW - 44 * MIN, now: NOW }).state, "online");
  assert.deepEqual(presenceOf({ props: {}, checkedAt: NOW - 45 * MIN, now: NOW }), { state: "offline", missed: 3, lastAt: NOW - 45 * MIN });
  assert.equal(presenceOf({ props: { checks_every: 5 }, checkedAt: NOW - 15 * MIN, now: NOW }).state, "offline");
  assert.equal(presenceOf({ props: { checks_every: 15 }, checkedAt: NOW - 44 * MIN, now: NOW }).state, "online");
  assert.equal(presenceOf({ props: { checks_every: 15 }, checkedAt: NOW - 45 * MIN, now: NOW }).state, "offline");
  assert.equal(presenceOf({ props: {}, checkedAt: null, now: NOW }).state, "never");
});

test("a paused bot is paused, never offline", () => {
  assert.equal(isPaused({ paused: true }), true);
  assert.equal(isPaused({ paused: "yes" }), true);
  assert.equal(isPaused({ status: "Paused" }), true);
  assert.equal(isPaused({ paused: false }), false);
  assert.equal(presenceOf({ props: { paused: true }, checkedAt: NOW - 30 * 24 * 60 * MIN, now: NOW }).state, "paused");
  assert.equal(presenceOf({ props: { paused: true }, checkedAt: null, now: NOW }).state, "paused");
});

test("a backup is the same owner's bot, never another person's", () => {
  const cards = botFolders.botCardsOf(
    [
      { path: "areas/bots/ada/ledger/about.md", props: { holder: "Ledger", bot: "claude", belongs_to: "@ada", backup: "Tally" } },
      { path: "areas/bots/ada/tally/about.md", props: { holder: "Tally", bot: "claude", belongs_to: "@ada" } },
      { path: "areas/bots/lin/atlas/about.md", props: { holder: "Atlas", bot: "claude", belongs_to: "@lin", backup: "Ledger" } },
      { path: "areas/bots/lin/muse/about.md", props: { holder: "Muse", bot: "muse", belongs_to: "@lin", backup: "Muse" } },
      { path: "areas/bots/lin/quill/about.md", props: { holder: "Quill", bot: "grok", belongs_to: "@lin", backup: "Nobody Here" } },
    ],
    "areas/bots",
  );
  const card = (slug) => cards.find((each) => each.slug === slug);
  const ledger = backupOf(cards, card("ledger"));
  assert.equal(ledger.name, "Tally");
  assert.equal(ledger.card, card("tally"));
  assert.deepEqual(backupOf(cards, card("atlas")), { name: "Ledger", refused: "not @lin's bot" });
  assert.deepEqual(backupOf(cards, card("muse")), { name: "Muse", refused: "it can't back itself up" });
  assert.deepEqual(backupOf(cards, card("quill")), { name: "Nobody Here", refused: "no such bot" });
  assert.equal(backupOf(cards, card("tally")), null);
});
