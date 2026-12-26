// A one-trip check-in whose answer is lost (flag `mcp.orient-one-trip-check`, SUPA-322; `src/workspaceStore/checkTries.js`),
// and what the one trip passes on: Bug Basher's review of context#1610 (2026-12-24), conditions A and B. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { TRY_KEPT_MS, checkTry } from "../src/workspaceStore/checkTries.js";
import { CHAT, FORGE, card, durableSqlite, settled, skip, world } from "./checkInWorld.mjs";

test("a handover notice is told on the second try when the first answer is lost, and only then", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const told = await w.checkIn({ lost: "answer" });
  assert.deepEqual(told.ops.filter((op) => op.startsWith("ws.bots.check")), ["ws.bots.checkin", "ws.bots.check"]);
  assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/);
  assert.match((await w.checkIn()).text, /^Nothing new/, "the next check-in is a new one");
  assert.doesNotMatch((await w.checkIn()).text, /passed from/);
});

test("a first check-in whose answer is lost still gets its full orient, as does one after a long gap", { skip }, async () => {
  const w = await world();
  await w.bind("forge", "Forge");
  assert.match((await w.checkIn({ lost: "answer" })).text, /^FULL ORIENT since never/);
  w.raw.sql.exec("UPDATE ws_bot_checks SET at = ? WHERE bot = 'forge'", Date.now() - 7 * 3_600_000);
  assert.match((await w.checkIn({ lost: "answer" })).text, /^FULL ORIENT since before/);
});

test("the second try says exactly what the lost one did", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  w.handOver();
  const call = { ...{ asked: "Forge", grantId: "g1", names: ["@ada"], fullAfterMs: 21_600_000 }, scope: "team", userId: "acct-ada", id: "try-0001" };
  const { check: lost } = await w.client.botsCheckIn(call);
  const again = await w.client.botsCheck({ bot: "forge", fullAfterMs: 21_600_000, scope: "team", userId: "acct-ada", id: "try-0001" });
  const still = ({ arrived: _arrived, ...answer }) => ({ ...answer, forPeople: undefined });
  assert.equal(lost.handovers.length, 1);
  assert.equal(typeof lost.previousAt, "number");
  assert.deepEqual(still(again), still(lost));
  for (const id of ["try-0002", undefined, "", "a b; --------", 7]) {
    const other = await w.client.botsCheck({ bot: "forge", scope: "team", userId: "acct-ada", ...(id === undefined ? {} : { id }) });
    assert.equal(other.handovers, undefined, `id ${id}: another check-in is not told again`);
  }
});

test("what a second try is told is judged for its reader, for that bot alone", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const call = { fullAfterMs: null, scope: "team", id: "try-0001" };
  assert.equal((await w.client.botsCheck({ ...call, bot: "forge" })).handovers.length, 1);
  const anvil = await w.client.botsCheck({ ...call, bot: "anvil" });
  assert.deepEqual([anvil.handovers, anvil.previousAt], [undefined, null], "another bot's check-in with that id is its own");
  w.raw.rows.putRules({ etag: "m.2", accessVersion: 2, folders: [{ prefix: "inbox", visibility: "private" }], notes: [] }, "member");
  assert.equal((await w.client.botsCheck({ ...call, bot: "forge" })).handovers, undefined, "a note made private since is not named");
});

test("a try is kept for minutes, and a third one still knows the first", { skip }, () => {
  const { sql } = durableSqlite();
  const first = checkTry(sql, "forge", "try-0001", 1_000);
  assert.equal(first.first, null);
  first.start(500);
  first.told([4, 5]);
  const second = checkTry(sql, "forge", "try-0001", 2_000);
  assert.deepEqual(second.first, { previousAt: 500, told: [4, 5] });
  second.start(second.first.previousAt);
  second.told([]);
  assert.deepEqual(checkTry(sql, "forge", "try-0001", 3_000).first, { previousAt: 500, told: [4, 5] });
  assert.equal(checkTry(sql, "forge", "try-0001", 1_001 + TRY_KEPT_MS).first, null);
  assert.equal(checkTry(sql, "", "try-0001", 1), null);
});

test("a call that fails before it is recorded falls back to the same answer, for the bot it was", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  const plain = await w.checkIn({ oneTrip: false });
  assert.match(plain.text, /^1 new for Forge/);
  for (const lost of ["call", "answer"]) {
    const fallen = await w.checkIn({ lost });
    assert.deepEqual([fallen.text, fallen.isError], [plain.text, false], lost);
    assert.ok(fallen.ops.includes("ws.mail.bound") && fallen.ops.includes("ws.bots.check"), lost);
  }
});

test("after a failed call the binding is read afresh, though a kept one would still let it in", { skip }, async () => {
  const w = await settled();
  // The kept binding, a minute old at most (`mcp.orient-bound-held`), still says yes on the way without the one trip.
  assert.match((await w.checkIn({ oneTrip: false, held: true })).text, /^Nothing new/);
  await w.client.mail.unbind({ grantId: "g1" });
  assert.match((await w.checkIn({ oneTrip: false, held: true })).text, /^Nothing new/);
  const after = await w.checkIn({ held: true, lost: "call" });
  assert.match(after.text, /^FULL ORIENT since /);
  assert.ok(!after.ops.includes("ws.bots.check"), "not let in, so nothing is recorded");
});

test("a card kept under a former username refuses the bot in one trip too", { skip }, async () => {
  const old = "bots/ada-old/forge/about.md";
  for (const [lines, says] of [["mail_name: forge-ada", /not checked in: this connection is bound as forge/], ["mail_name: forge\nruns_on: cloudflare\ndirect_mail_since: 2026-12-01", /managed runner/]]) {
    const w = await world({ cards: { [old]: card("Forge", lines, "@ada-old") } });
    await w.bind("forge", "Forge");
    const told = [];
    for (const oneTrip of [false, true]) told.push(await w.checkIn({ oneTrip, formerNames: ["@ada-old"] }));
    assert.match(told[0].text, says);
    assert.equal(told[1].text, told[0].text);
    assert.deepEqual(w.checks(), []);
  }
});

test("where two bots on the connection share a name the object gives the gateway's answer", { skip }, async () => {
  // Neither card is Ada's own, so only every card read together says which one "Forge" is.
  const w = await world({ cards: { "bots/ben/forge/about.md": card("Forge", "mail_name: forge-ben", "@ben") } });
  await w.bind("forge", "Forge");
  await w.bind("forge-ben", "Forge");
  await w.checkIn({ oneTrip: false });
  assert.deepEqual(w.checks(), ["forge-ben"]);
  const answer = await w.client.botsCheckIn({ asked: "Forge", grantId: "g1", names: ["@ada"], scope: "team" });
  assert.equal(answer.bot, "forge-ben");
  assert.deepEqual(w.checks(), ["forge-ben"]);
});

test("the cursor, the work list and the reader's clearance reach the check", { skip }, async () => {
  const w = await settled();
  const { cursor } = await w.client.botsCheck({ bot: "forge", scope: "team", userId: "acct-ada" });
  await w.ask("pos-1", "inbox/mail/direct/pos-3--pos-1.md");
  w.raw.areaRoutines.inbox.add({ bot: "forge", noteId: null, note: "inbox/mail/direct/gone.md", kind: "mail", addressed: "one", ask: 1, from: "anvil", at: Date.now(), thread: "t_gone" });
  w.raw.areaRoutines.inbox.closeThread({ note: "inbox/mail/direct/gone.md" }, "t_gone", Date.now());
  const reader = { scope: "team", userId: "acct-ada", after: cursor };
  const trip = async (more) => (await w.client.botsCheckIn({ asked: "Forge", grantId: "g1", names: ["@ada"], ...reader, ...more })).check;
  assert.deepEqual((await trip()).missed.lines.map((line) => line.note), ["inbox/mail/direct/gone.md"], "what came and went since the cursor");
  assert.equal((await trip({ after: null })).missed, undefined);
  assert.deepEqual((await trip()).forPeople.map(({ person, asks }) => [person, asks.length]), [["@ada", 1]], "the asks of the person it assists");
  w.raw.areaRoutines.inbox.block("forge", { task: "a".repeat(24), version: "b".repeat(24), on: "ada", until: Date.now() + 3_600_000 }, Date.now());
  assert.equal((await trip({ work: true })).taskBlocks?.length, 1, "the work list's own rows");
  assert.equal((await trip()).taskBlocks, undefined);
  // And the gateway sends them.
  const sent = (await w.checkIn({ clientId: "context_bot_runner_forge", hold: { work: true, cursor: String(cursor) } })).bodies[0];
  assert.deepEqual([sent.after, sent.work, sent.clientId], [cursor, true, "context_bot_runner_forge"]);
});

test("a managed runner is known by its connection in one trip, and a check-in that waits takes its own trips", { skip }, async () => {
  const w = await world({ cards: { [FORGE]: card("Forge", "runs_on: cloudflare\ndirect_mail_since: 2026-12-01") } });
  await w.bind("forge", "Forge");
  const runner = await w.checkIn({ clientId: "context_bot_runner_forge" });
  assert.deepEqual(runner.ops.filter((op) => op.startsWith("ws.bots.check")), ["ws.bots.checkin"]);
  assert.deepEqual(w.checks(), ["forge"]);
  w.handOver();
  const waited = await w.checkIn({ clientId: "context_bot_runner_forge", hold: { wait: 0.01 } });
  assert.ok(!waited.ops.includes("ws.bots.checkin") && waited.ops.includes("ws.bots.check"));
});

test("with mcp.orient-check-once on too, the one trip gets the cut and the timing, and says the same", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  const plain = await w.checkIn();
  const both = await w.checkIn({ cut: true });
  assert.match(both.text, /^1 new for Forge:/);
  assert.equal(both.text, plain.text);
  assert.deepEqual([plain, both].map(({ ops, bodies }) => [ops.filter((op) => op.startsWith("ws.bots.check")), bodies.map((body) => body.once)]), [[["ws.bots.checkin"], [undefined]], [["ws.bots.checkin"], [true]]]);
  assert.ok(both.statements < plain.statements * 0.9, `the object looked things up once: ${both.statements} of ${plain.statements}`);
  assert.deepEqual([plain.took, both.took], [["check_waited", "check_worked"], ["check_waited", "check_worked"]]);
});

test("with both flags on, a lost answer still tells its handover notice once, on the second try", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const told = await w.checkIn({ lost: "answer", cut: true });
  assert.deepEqual(told.bodies.map((body) => body.once), [true, true], "the second try gets the cut as well");
  assert.equal(told.bodies[0].id, told.bodies[1].id);
  assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/);
  assert.match((await w.checkIn({ cut: true })).text, /^Nothing new/);
});

// Bug Basher's review of context#1702. Sabotage: drop the `try` around the timing in `orient/botCheck.js` → fails.
test("an error in the timing loses neither the answer nor a waiting notice, in either kind of check-in", { skip }, async () => {
  for (const oneTrip of [true, false]) {
    const w = await settled();
    w.handOver();
    let threw = 0;
    const timer = () => {
      threw += 1;
      throw new Error("the timer broke");
    };
    const told = await w.checkIn({ oneTrip, timer });
    assert.ok(threw > 0, "the timer was used");
    assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/, `one trip ${oneTrip}`);
  }
});
