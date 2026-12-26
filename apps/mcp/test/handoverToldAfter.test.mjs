// A handover notice is marked told only once an answer has shown it (flag `mcp.handover-told-after`, SUPA-380).
// Made-up values only. Sabotage: mark at the read again in `botHandover.js` `noticesFor` → cases 1 to 3 fail; mark on
// every work list page in `workList.js` → the two-page test fails; drop `sender = ?` in `told` → the other-bot test fails.
import test from "node:test";
import assert from "node:assert/strict";
import { settleComment } from "../src/orient/settleComment.js";
import { workTasks } from "../src/orient/workList.js";
import { skip, settled, world, CHAT } from "./checkInWorld.mjs";

const NOTICE = /passed from anvil to quill/;
const BOTH = [false, true];

/** The next check-in shows the notice, and the one after does not. */
async function shownOnceNext(w, options) {
  assert.match((await w.checkIn(options)).text, NOTICE, "the notice is still there");
  assert.doesNotMatch((await w.checkIn(options)).text, NOTICE, "and then it is told");
}

for (const oneTrip of BOTH) {
  const how = oneTrip ? "in one trip" : "in three trips";

  test(`case 1, ${how}: a full orient that fails leaves the notice`, { skip }, async () => {
    const w = await settled();
    w.raw.sql.exec("UPDATE ws_bot_checks SET at = ? WHERE bot = 'forge'", Date.now() - 7 * 3_600_000);
    w.handOver();
    await assert.rejects(w.checkIn({ oneTrip, failFull: true }), /full orient failed/);
    await shownOnceNext(w, { oneTrip });
  });

  for (const [call, block] of [
    ["a stale blocker call", { id: "none", version: "none", on: "Ada", until: Date.now() + 3_600_000 }],
    ["a stale settle call", { id: "none", version: "none", done: true }],
  ]) {
    test(`case 2, ${how}: ${call} leaves the notice`, { skip }, async () => {
      const w = await settled();
      w.handOver();
      assert.match((await w.checkIn({ oneTrip, hold: { work: true, block } })).text, /^Stale/);
      await shownOnceNext(w, { oneTrip });
    });
  }

  test(`case 2, ${how}: a blocker that is saved leaves the notice, though its answer lists it`, { skip }, async () => {
    const w = await settled();
    await w.ask("pos-2", CHAT);
    const [mail] = JSON.parse((await w.checkIn({ oneTrip, hold: { work: true } })).text).tasks.filter((task) => task.kind === "mail");
    w.handOver();
    const block = { id: mail.id, version: mail.version, on: "Ada", until: Date.now() + 3_600_000 };
    assert.equal(JSON.parse((await w.checkIn({ oneTrip, hold: { work: true, block } })).text).blocked, true);
    assert.deepEqual(w.told(), [false], "a runner reads only whether the call worked");
  });

  test(`case 3, ${how}: every check-in answer lost leaves the notice`, { skip }, async () => {
    const w = await settled();
    w.handOver();
    assert.match((await w.checkIn({ oneTrip, lost: "every" })).text, /^Check-ins aren't available/);
    await shownOnceNext(w, { oneTrip });
  });

  test(`${how}: a call that marks the notice and fails shows it again, never loses it`, { skip }, async () => {
    const w = await settled();
    w.handOver();
    assert.match((await w.checkIn({ oneTrip, lost: "told" })).text, NOTICE);
    await shownOnceNext(w, { oneTrip });
  });

  test(`${how}: with the flag off a notice is told as it is read`, { skip }, async () => {
    const w = await settled();
    w.handOver();
    const told = await w.checkIn({ oneTrip, toldOnRead: true });
    assert.match(told.text, NOTICE);
    assert.ok(!told.ops.includes("ws.bots.told"));
    assert.deepEqual(w.told(), [true]);
  });
}

test("a comment that is settled leaves the notice for the next check-in", async () => {
  const comment = { kind: "comment", note: "areas/ops/plan.md", thread: "abc1", at: 1, workKey: ["areas/ops/plan.md", "abc1", "forge"] };
  const [task] = await workTasks("forge", { items: [comment] });
  const asked = [];
  const store = {
    objectComments: { settle: async () => ({ answered: 1 }) },
    objectBots: { check: async (_bot, options) => (asked.push(options), { items: [], cursor: 1 }) },
  };
  await settleComment(store, "forge", { items: [comment] }, task, { work: true, reviews: [], managed: false, keep: { keepNotices: true } });
  assert.deepEqual(asked, [{ work: true, keepNotices: true }]);
});

test("a work list longer than a page marks its notices only when the last page is served", { skip }, async () => {
  const w = await settled();
  for (let n = 0; n < 24; n += 1) await w.ask("pos-2", `inbox/mail/direct/pos-3--pos-2-${n}.md`);
  w.handOver();
  const hold = { work: true };
  const first = JSON.parse((await w.checkIn({ hold })).text);
  assert.ok(first.total > 20 && first.nextPage, "two pages");
  assert.deepEqual(w.told(), [false], "the first page marks nothing");
  const second = await w.checkIn({ hold: { ...hold, workPage: first.nextPage } });
  assert.equal(second.isError, false, second.text);
  const page = JSON.parse(second.text);
  assert.equal(page.nextPage, undefined);
  assert.equal([...first.tasks, ...page.tasks].filter((task) => task.kind === "handover").length, 1);
  assert.deepEqual(w.told(), [true]);
  assert.ok(!JSON.parse((await w.checkIn({ hold })).text).tasks.some((task) => task.kind === "handover"));
});

test("one bot cannot mark another bot's notice told", { skip }, async () => {
  const w = await world();
  w.handOver();
  const [{ id }] = w.raw.sql.exec("SELECT id FROM ws_bot_handovers").toArray();
  const call = { scope: "team", userId: "acct-ada" };
  await w.client.botsTold({ ...call, bot: "anvil", ids: [id] });
  await w.client.botsTold({ ...call, bot: "forge", ids: ["1", null] });
  assert.deepEqual(w.told(), [false]);
  await w.client.botsTold({ ...call, bot: "forge", ids: [id] });
  assert.deepEqual(w.told(), [true]);
});

// The check-ins above hand `botCheckAnswer` a marked store; this one comes in through the tool entry, where the flag is read.
test("case 2 through the tool entry: the caller's own flags decide", { skip }, async () => {
  const block = { id: "none", version: "none", on: "Ada", until: Date.now() + 3_600_000 };
  const caller = (flags) => ({ workspaceId: "w", scope: "team", grantId: "g1", clientId: "claude", flags });
  for (const [flags, kept] of [[["mcp.handover-told-after"], true], [[], false]]) {
    const w = await settled();
    w.handOver();
    const session = { ...caller(flags), workspaceId: w.workspaceId };
    assert.match((await w.checkIn({ session, hold: { work: true, block } })).text, /^Stale/);
    assert.deepEqual(w.told(), [!kept]);
  }
});
