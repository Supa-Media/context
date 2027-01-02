/**
 * Phone alerts for mail to a position a person's Tex holds (SUPA-376 with SUPA-367): with Tex's inbox on, none while Tex
 * has it and one when it becomes the person's; with it off, the alert as before. The save, the obligation, the hand-over
 * and the alert are the real ones (`phoneAlertsWorld.mjs`). Made-up people and mail only.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted. The whole fix taken out fails every case with the inbox
 * on but "for approval" and "stays theirs", which hold what already worked.
 *   phoneAlertWatch.js  drop the `passedTo` check           → "an ask Tex has", "leaves it two hours"
 *                       drop `texSeats.size > 0` there       → "inbox off"
 *                       drop `handedOver(userId)`            → "passes it on", after 5 seconds
 *                       drop `!viaTex`                       → "nobody twice"
 *                       read `row.at` for a hand-over        → "read before"
 *                       drop the open-obligation check       → "answered after"
 *                       queue it at the ask's own time       → "leaves it two hours"
 *                       drop the `TEX` check in `handedOver` → "a bot assistant's hand-back"
 *   unopenedApprovals.js drop `arms.get(sql)?.()`           → "quiet workspace"
 *   asks/list.js        read `named.userId` for `opened`, or `named` for `caller` → "no bot"
 *   texInbox.js         drop the `handedOver` call           → "passes it on", "leaves it two hours"
 */
import test from "node:test";
import assert from "node:assert/strict";

let skip = false;
try {
  await import("node:sqlite");
} catch {
  skip = "node:sqlite is not in this Node";
}
const { DIRECT, NOW, iso, noteOf, phone, world } = skip ? {} : await import("./phoneAlertsWorld.mjs");
const { seedSeats } = await import("./orgSeats.mjs");
const { serveAsksLeave } = skip ? {} : await import("../src/workspaceStore/asks/looks.js");
const { mailSeen } = skip ? {} : await import("../src/workspaceStore/mailRows/seen.js");
const { serveAsksList } = skip ? {} : await import("../src/workspaceStore/asks/list.js");
const { RAISE_AFTER_MS } = skip ? {} : await import("../src/workspaceStore/unopenedApprovals.js");
const { TEX_MAIL_DUE_MS } = await import("../src/workspaceStore/texInbox.js");

const NOTE = "inbox/mail/direct/pos-2--pos-9.md";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const seat = (id, actor, parent, more = {}) => ({ id, path: `inbox/seats/${id}.md`, title: `Job ${id}`, kind: "bot", actor, parent, aliases: [], ...more });

/** Ada holds pos-1 and Bo pos-5; Tex holds pos-9 under Ada; the bot atlas holds pos-2. */
async function office(t, { inbox = "on" } = {}) {
  const w = await world(t);
  Object.assign(w.env, { CONTEXT_ORG_CORE: "on", ...(inbox === null ? {} : { CONTEXT_TEX_INBOX: inbox }) });
  seedSeats(w.store.sql, [
    seat("pos-1", "u_ada", null, { kind: "human", handle: "@ada" }),
    seat("pos-2", "atlas", "pos-1"),
    seat("pos-5", "u_bo", "pos-1", { kind: "human", handle: "@bo" }),
    seat("pos-9", "tex", "pos-1"),
  ]);
  for (const who of ["ada", "bo"]) await w.withPhone(who);
  const lines = [];
  /** The one thread here, by its id inside the note. */
  const thread = () => w.store.sql.exec("SELECT id FROM ws_mail_threads").toArray()[0].id.split(":")[1];
  /** One more line in that thread, written now; the first, at the start, opens it. */
  const say = async (text, { from = "atlas", to = "role:pos-9", kind = "ask" } = {}) => {
    const re = w.clock.now === NOW ? undefined : iso(NOW);
    lines.push(`- ${iso(w.clock.now)} ${from} to ${to}${kind === null ? "" : ` [${kind}]`}${re === undefined ? "" : ` [re ${re}]`}: ${text}`);
    await w.write(DIRECT, NOTE, noteOf(lines));
  };
  const owed = () => w.store.sql.exec("SELECT rowid AS n, * FROM ws_obligations").toArray();
  /** Tex passes on everything it has, as `manage asks { op: "leave" }` does. */
  const passOn = () => {
    const asks = owed().filter((row) => row.handled_by === "tex" && row.receipt === null).map((row) => `ob-${row.n}`);
    const as = { userId: "u_ada", handles: ["@ada"], audience: "member", app: "Tex", why: "Yours to pick" };
    return serveAsksLeave(w.store, { ...as, asks, seen: w.clock.now }, { sees: () => true, clearance: "team" }, { now: w.clock.now });
  };
  /** The object's alarm at the end of `ms`: what is overdue is handed back, then what is due is sent. */
  const later = async (ms) => {
    w.clock.now += ms;
    w.store.obligationsDue.run();
    await w.store.phoneAlerts.run();
    return w.expo.sent;
  };
  /** Past every hand-back there could be, and the ten seconds an alert from one would wait. */
  const muchLater = async () => (await later(25 * HOUR), await later(10 * SECOND));
  return { ...w, thread, say, owed, passOn, later, muchLater };
}
const to = (sent) => sent.map((each) => each.to);

test("inbox on: an ask Tex has alerts nobody, and none comes when Tex answers it", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  assert.deepEqual(w.owed().map((row) => [row.owed_by, row.handled_by]), [["u_ada", "tex"]]);
  assert.deepEqual(to(await w.later(10 * SECOND)), []);
  assert.deepEqual(to(await w.later(HOUR)), []);
  await w.say("The blue one", { from: "tex", to: "role:pos-2", kind: null });
  await w.later(10 * SECOND);
  assert.deepEqual(to(await w.muchLater()), []);
});

test("inbox on: an ask for approval alerts the person at once, and once", { skip }, async (t) => {
  const w = await office(t);
  await w.say("[approval] May I book it?");
  const sent = await w.later(10 * SECOND);
  assert.deepEqual(to(sent), [phone("ada")]);
  assert.equal(sent[0].body, "Needs your answer");
  assert.equal((await w.muchLater()).length, 1);
});

test("inbox on: one alert when Tex passes it on, however long Tex had it", { skip }, async (t) => {
  // Before the ask was judged, soon after, and past both the ten minutes a message is fresh and the hour it is late.
  for (const had of [5 * SECOND, MINUTE, 90 * MINUTE]) {
    await t.test(`after ${had / SECOND} seconds`, async (each) => {
      const w = await office(each);
      await w.say("Which one?");
      assert.equal((await w.later(had)).length, 0);
      assert.deepEqual(w.passOn().results.map((one) => one.outcome), ["left"]);
      for (let n = 0; n < 4; n += 1) await w.later(5 * SECOND);
      assert.deepEqual(to(w.expo.sent), [phone("ada")]);
      assert.equal(w.expo.sent[0].body, "Needs your answer");
      assert.equal((await w.muchLater()).length, 1);
    });
  }
});

test("inbox on: an ask that came with Mail off alerts once Tex passes it on with Mail on, and not before", { skip }, async (t) => {
  const { appsOff } = await import("../src/workspaceStore/appsOff.js");
  const w = await office(t);
  const apps = appsOff(w.store.sql, { now: () => w.clock.now });
  apps.told(["mail"]);
  await w.say("Which one?");
  await w.later(MINUTE);
  apps.told([]);
  assert.equal((await w.later(MINUTE)).length, 0);
  w.passOn();
  assert.deepEqual(to(await w.later(10 * SECOND)), [phone("ada")]);
});

test("inbox on: one alert when Tex leaves it two hours", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  assert.equal((await w.later(10 * SECOND)).length, 0);
  assert.equal((await w.later(TEX_MAIL_DUE_MS - 20 * SECOND)).length, 0);
  await w.later(20 * SECOND);
  assert.deepEqual(to(await w.later(10 * SECOND)), [phone("ada")]);
  assert.equal((await w.muchLater()).length, 1);
});

test("inbox on: a thread that is the person's stays theirs, so its next message alerts them", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  w.passOn();
  assert.equal((await w.later(10 * SECOND)).length, 1);
  await w.say("Still need this", { kind: "ask" });
  assert.equal((await w.later(10 * SECOND)).length, 2);
});

test("inbox on: read or answered right after it was passed on, it alerts nobody; read before, it still does", { skip }, async (t) => {
  const cases = [
    ["read after", async (w) => (w.passOn(), (w.clock.now += SECOND), mailSeen(w.store.sql).mark("u_ada", `${DIRECT}:${w.thread()}`, w.clock.now)), 0],
    ["answered after", async (w) => (w.passOn(), (w.clock.now += SECOND), await w.say("never mind", { kind: "close" })), 0],
    ["read before", async (w) => (mailSeen(w.store.sql).mark("u_ada", `${DIRECT}:${w.thread()}`, w.clock.now), (w.clock.now += SECOND), w.passOn()), 1],
  ];
  for (const [what, act, count] of cases) {
    await t.test(what, async (each) => {
      const w = await office(each);
      await w.say("Which one?");
      await w.later(MINUTE);
      await act(w);
      assert.equal((await w.later(10 * SECOND)).length, count);
    });
  }
});

test("inbox on: a line that names others too tells them when it lands, and nobody twice", { skip }, async (t) => {
  for (const [also, first, after] of [["role:pos-5", ["bo"], ["bo", "ada"]], ["role:pos-1", ["ada"], ["ada"]]]) {
    await t.test(also, async (each) => {
      const w = await office(each);
      await w.say(`[also: ${also}] Which one?`);
      assert.deepEqual(to(await w.later(10 * SECOND)), first.map((who) => phone(who)));
      w.passOn();
      assert.deepEqual(to(await w.later(10 * SECOND)), after.map((who) => phone(who)));
    });
  }
});

test("inbox on: a phone service that is down is tried again, for one alert", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  await w.later(90 * MINUTE);
  w.passOn();
  w.expo.answer = () => Response.json({}, { status: 503 });
  assert.equal((await w.later(10 * SECOND)).length, 0);
  w.expo.answer = null;
  assert.deepEqual(to(await w.later(MINUTE)), [phone("ada")]);
  assert.equal((await w.later(MINUTE)).length, 1);
});

test("inbox off, or on for another workspace: the alert is as before, at once and once", { skip }, async (t) => {
  for (const inbox of [null, "elsewhere"]) {
    await t.test(String(inbox), async (each) => {
      const w = await office(each, { inbox });
      await w.say("Which one?");
      const sent = await w.later(10 * SECOND);
      assert.deepEqual(to(sent), [phone("ada")]);
      assert.equal(sent[0].body, "Needs your answer");
      assert.equal((await w.muchLater()).length, 1);
    });
  }
});

test("a bot assistant's hand-back queues nothing: its person was told when the ask landed", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  const [row] = w.owed();
  w.store.phoneAlerts.handedOver([{ ...row, handled_by: "atlas" }]);
  assert.deepEqual(w.queued().filter((each) => each.kind === "handed"), []);
  w.store.phoneAlerts.handedOver([row]);
  assert.equal(w.queued().filter((each) => each.kind === "handed").length, 1);
});

test("alerts off: a hand-over queues nothing", { skip }, async (t) => {
  const w = await office(t);
  await w.say("Which one?");
  w.env.CONTEXT_PHONE_ALERTS = "off";
  w.passOn();
  assert.deepEqual(w.queued().filter((row) => row.kind === "handed"), []);
});

test("inbox on: on a quiet workspace, an approval nobody opens wakes their Tex an hour later, by the object's own alarm", { skip }, async (t) => {
  const w = await office(t);
  const woken = [];
  w.env.TEXTING = { asksWaiting: async ({ userId }) => (woken.push(userId), { taken: true }) };
  const team = w.object("team");
  // Every job has just said it has nothing to do, and nothing else happens here.
  await team.alarm();
  w.clock.now += 6 * MINUTE;
  await team.alarm();
  const asked = (w.clock.now += MINUTE);
  await w.say("[approval] May I book it?");
  let fired = 0;
  for (let at = w.alarmOf("team"); at !== null && at <= asked + RAISE_AFTER_MS && fired < 50; at = w.alarmOf("team")) {
    fired += 1;
    w.clock.now = Math.max(w.clock.now, at);
    const before = w.alarmOf("team");
    await team.alarm();
    await new Promise((resolve) => setImmediate(resolve));
    if (w.alarmOf("team") === before) break;
  }
  assert.deepEqual(woken, ["u_ada"]);
  assert.equal(w.clock.now, asked + RAISE_AFTER_MS);
});

test("whether they opened an approval is told to them and to no bot on their account", { skip }, async (t) => {
  const w = await office(t);
  await w.say("[approval] May I book it?");
  const judge = { sees: () => true, clearance: "team" };
  const ada = { userId: "u_ada", handles: ["@ada"] };
  const listed = (fields, store = w.store) => {
    const answer = serveAsksList(store, fields, judge, { now: w.clock.now });
    const asks = [...answer.you, ...answer.directs, ...answer.team].filter((ask) => ask.approval === true);
    return asks.map((ask) => ask.facts.opened);
  };
  assert.deepEqual(listed(ada), [false]);
  // A bot signed in as Ada, naming Ada's list: it sees the ask, and nothing of what Ada has read.
  assert.deepEqual(listed({ ...ada, helper: "atlas", for: "@ada" }), [undefined]);
  // Nor on its own list, where the account is Ada's too.
  const own = await office(t);
  await own.say("[approval] May I book it?", { from: "@bo", to: "role:pos-2" });
  assert.deepEqual(listed({ ...ada, helper: "atlas" }, own.store), [undefined]);
});
