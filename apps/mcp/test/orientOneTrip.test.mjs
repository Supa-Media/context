// A check-in answered in one trip (flag `mcp.orient-one-trip-check`, SUPA-322; `src/workspaceStore/serveBotCheckIn.js`)
// says yes only where the three trips do, records nothing where it does not, and never keeps a binding. Fake values only.
//
// Sabotage: return `bots[0].bot` from `botOf` → the refusals fail; keep `bots` between calls → "stops working at once"
// fails; run `serveBotCheck` before looking at `stale` → the sheet test fails; drop `whole` → the unserved test fails.
import test from "node:test";
import assert from "node:assert/strict";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { noCard } from "./cardRead.mjs";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

let worlds = 0;
const card = (lines) => `---\nkind: agent\nbot: grok\nbelongs_to: "@ada"\n${lines}\n---\n`;
const FORGE = "bots/ada/forge/about.md";
const SHEET = "projects/inbox-steps/lifecycle.csv";

async function world({ cardText = card("holder: Forge"), sheet = false, visibility = "team" } = {}) {
  // Its own id: the gateway keeps a binding a minute per workspace and grant, and no world may lean on another's.
  const WS = `ws_one_trip_${(worlds += 1)}`;
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-one-trip" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, {});
  const raw = object.ready();
  raw.rows.pinWorkspace(WS);
  const folders = ["areas", "bots", "bots/ada", "bots/ada/forge", "projects", "projects/inbox-steps"];
  raw.rows.put(folders.map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  const noteId = "0199a000-0000-7000-8000-000000000001";
  const { etag } = await raw.objects.put(`notes/${noteId}.md`, cardText);
  raw.rows.put([{ id: "row-1", noteId, path: FORGE, kind: "file", storageKey: `notes/${noteId}.md`, etag, at: 2 }]);
  if (sheet) raw.rows.put([{ id: "row-2", noteId: "0199a000-0000-7000-8000-000000000002", path: SHEET, kind: "file", storageKey: "files/0199a000-0000-7000-8000-000000000002.csv", etag: "s1", at: 2 }]);
  raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility }, { prefix: "projects", visibility: "team" }], notes: [] }, "member");
  raw.rows.setHome("object");
  raw.rows.markBackfilled(1);
  const ops = [];
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        async fetch(request) {
          ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call"))).op);
          return await object.fetch(request);
        },
      }),
    },
  };
  const client = workspaceClient(env, WS);
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS };
  const handed = [];
  /** One request on `grantId`, with the flag on or off. */
  const checkIn = async (oneTrip, { asked = "Forge", grantId = "g1", clientId = "claude", unserved = false } = {}) => {
    ops.length = 0;
    const bots = objectFirstBots(reading);
    const store = {
      ...(oneTrip ? { orientOneTripCheck: true } : {}),
      orientHeldBinding: true,
      actor: { name: "@ada", workspaceId: WS, grantId, clientId },
      objectReading: reading,
      objectBots: { ...bots, lifecycleSaved: async (path, text, more) => (handed.push(path), await bots.lifecycleSaved(path, text, more)) },
      treeFacts: async (request) => await client.facts({ ...request, scope: "team", groups: [], audience: "member" }),
      get: async () => ({ etag: "s1", text: async () => "id,step,type,owner,approvers,due,state,by,at,link,approved\nbrief,Write the brief,blocking,Forge,,,active,,,,\n" }),
    };
    if (unserved) raw.facts.botCard = () => ({ served: false });
    const result = await botCheckAnswer(store, asked, null);
    return { text: result.content[0].text.replace(/cursor: "\d+"/, "cursor"), isError: result.isError === true, ops: [...ops] };
  };
  const bind = (bot, name, grantId = "g1") => client.mail.bind({ grantId, bot, name });
  const checks = () => raw.areaRoutines.inbox.checks().map((each) => each.bot);
  return { raw, client, checkIn, bind, checks, handed };
}

test("a bound bot's check-in is one call, with the same answer", { skip }, async () => {
  const answers = [];
  for (const oneTrip of [false, true]) {
    const w = await world();
    await w.bind("forge", "Forge");
    await w.checkIn(oneTrip);
    const second = await w.checkIn(oneTrip);
    answers.push(second.text);
    assert.deepEqual(w.checks(), ["forge"]);
    if (oneTrip) assert.deepEqual(second.ops.filter((op) => /bound|stale|bots|facts/.test(op)).slice(0, 1), ["ws.bots.checkin"]);
    if (oneTrip) for (const op of ["ws.mail.bound", "ws.lifecycle.stale", "ws.bots.check"]) assert.ok(!second.ops.includes(op), op);
  }
  assert.match(answers[0], /^Nothing new/);
  assert.equal(answers[1], answers[0]);
});

test("who is refused, and what they are told, is the same in one trip, and nothing is recorded", { skip }, async () => {
  const exclusive = card("holder: Forge\nruns_on: cloudflare\ndirect_mail_since: 2026-12-01");
  const cases = [
    ["unbound", {}, null, {}, /own connection checks it in/],
    ["bound as another bot", {}, ["other", "Other"], {}, /own connection checks it in/],
    ["another connection's binding", {}, ["forge", "Forge", "g2"], {}, /own connection checks it in/],
    ["a stale name", { cardText: card("holder: Forge\nmail_name: forge-ada") }, ["forge", "Forge"], {}, /not checked in: this connection is bound as forge/],
    ["a mailbox its managed runner holds", { cardText: exclusive }, ["forge", "Forge"], {}, /managed runner/],
  ];
  for (const [label, options, binding, request, says] of cases) {
    const told = [];
    for (const oneTrip of [false, true]) {
      const w = await world(options);
      if (binding) await w.bind(...binding);
      const answer = await w.checkIn(oneTrip, request);
      assert.match(answer.text, says, label);
      assert.deepEqual(w.checks(), [], `${label}: nothing recorded`);
      assert.ok(!answer.ops.includes("ws.bots.check"), label);
      told.push({ text: answer.text, isError: answer.isError });
    }
    assert.deepEqual(told[1], told[0], label);
  }
  // Its own managed runner is let in.
  const w = await world({ cardText: exclusive });
  await w.bind("forge", "Forge");
  await w.checkIn(true, { clientId: "context_bot_runner_forge" });
  assert.deepEqual(w.checks(), ["forge"]);
});

test("a removed binding stops working at once, though the gateway keeps one a minute", { skip }, async () => {
  const w = await world();
  await w.bind("forge", "Forge", "g-removed");
  // Without the flag the held binding is kept in this isolate; with it the next check-in must not lean on that.
  await w.checkIn(false, { grantId: "g-removed" });
  assert.match((await w.checkIn(true, { grantId: "g-removed" })).text, /^Nothing new/);
  await w.client.mail.unbind({ grantId: "g-removed" });
  const after = await w.checkIn(true, { grantId: "g-removed" });
  assert.match(after.text, /own connection checks it in/);
  assert.ok(!after.ops.includes("ws.bots.check"));
});

test("an unread lifecycle sheet is handed over before the queue is read, so its step is in this answer", { skip }, async () => {
  const answers = [];
  for (const oneTrip of [false, true]) {
    const w = await world({ sheet: true });
    await w.bind("forge", "Forge");
    const answer = await w.checkIn(oneTrip);
    assert.deepEqual(w.handed, [SHEET]);
    assert.match(answer.text, /lifecycle step "Write the brief"/);
    assert.equal(answer.ops.filter((op) => op === "ws.bots.check").length, 1);
    assert.equal(answer.ops.includes("ws.lifecycle.stale"), !oneTrip);
    answers.push(answer.text.replace(/waiting [^,:]*/g, "waiting"));
  }
  assert.equal(answers[1], answers[0]);
});

test("facts the object cannot answer go back to the gateway unrecorded, and it asks for another try", { skip }, async () => {
  const w = await world();
  await w.bind("forge", "Forge");
  // A card's folder is settled here too, in the one trip.
  assert.equal((await w.client.botsCheckIn({ asked: "bots/ada/forge", grantId: "g1", names: ["@ada"], scope: "team" })).bot, "forge");
  const unread = await world();
  await unread.bind("forge", "Forge");
  unread.raw.facts.botCard = () => ({ served: false });
  assert.deepEqual(await unread.client.botsCheckIn({ asked: "Forge", grantId: "g1", names: ["@ada"], scope: "team" }), { served: true });
  const fallen = await unread.checkIn(true, { unserved: true });
  assert.ok(fallen.ops.includes("ws.mail.bound"));
  assert.match(fallen.text, /^Couldn't read this bot's card/);
  assert.deepEqual(unread.checks(), []);
});

test("a card this reader may not see is never told to it", { skip }, async () => {
  const w = await world({ cardText: card("holder: Forge\nmail_name: forge-hidden"), visibility: "private" });
  await w.bind("forge", "Forge");
  const answer = await w.checkIn(true);
  assert.doesNotMatch(answer.text, /forge-hidden/);
});

/** A managed runner's work list over a fake object: what was asked, in order, and the check-in held until `release`. */
function runner({ oneTrip = true, clientId = "context_bot_runner_forge", bot = "forge" } = {}) {
  const seen = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const empty = { items: [], cursor: 1, previousAt: 1 };
  const store = {
    ...(oneTrip ? { orientOneTripCheck: true } : {}),
    actor: { name: "@ada", workspaceId: "ws_runner", grantId: "g1", clientId },
    objectReading: { client: { mail: { bound: async () => (seen.push("bound"), await gate, { served: true, bots: [{ bot, name: "Forge" }] }) } }, home: "object", scope: "team", names: [], workspaceId: "ws_runner" },
    treeFacts: noCard,
    objectBots: { check: async () => (seen.push("check"), empty), checkIn: async () => (seen.push("checkin"), await gate, { bot, answer: empty }) },
    projectDecisionReviews: async (name) => (seen.push(`reviews:${name}`), []),
  };
  return { seen, release, answer: botCheckAnswer(store, "Forge", null, Date.now(), undefined, { work: true }) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a runner's decision reviews are read beside its check-in, once, and after it without the flag", async () => {
  const on = runner();
  await settle();
  assert.deepEqual([...on.seen].sort(), ["checkin", "reviews:forge"]);
  on.release();
  assert.notEqual((await on.answer).isError, true);
  assert.equal(on.seen.length, 2, "not asked again");
  const off = runner({ oneTrip: false });
  await settle();
  assert.deepEqual(off.seen, ["bound"]);
  off.release();
  await off.answer;
  assert.deepEqual(off.seen, ["bound", "check", "reviews:forge"]);
});

test("early reviews are for a managed runner only, and never used for another bot", async () => {
  const person = runner({ clientId: "claude" });
  await settle();
  assert.deepEqual(person.seen, ["checkin"]);
  person.release();
  await person.answer;
  const other = runner({ clientId: "context_bot_runner_other" });
  other.release();
  await other.answer;
  assert.deepEqual(other.seen.filter((each) => each.startsWith("reviews")).sort(), ["reviews:forge", "reviews:other"], "asked again as the bot the check-in named");
});

// Sabotage: drop `waitForMarks` from `serveBotCheckIn`, or judge before it → this fails.
test("a change to access still on its way is waited for, then judged; one that never lands is not answered", { skip }, async () => {
  const fields = { asked: "Forge", grantId: "g1", names: ["@ada"], scope: "team" };
  const w = await world({ cardText: card("holder: Forge\nmail_name: forge-hidden"), sheet: true });
  await w.bind("forge", "Forge");
  let looks = 0;
  w.raw.marks = {
    behind: () => {
      looks += 1;
      if (looks === 3) w.raw.rows.putRules({ etag: "m.2", accessVersion: 2, folders: [{ prefix: "bots", visibility: "private" }, { prefix: "projects", visibility: "private" }], notes: [] }, "member");
      return looks < 3;
    },
    count: () => 0,
  };
  // Judged by the new rules, the card is hidden, so this connection is not checked in, and the sheet is not named.
  const answer = await w.client.botsCheckIn(fields);
  assert.deepEqual(answer, { served: true });
  assert.deepEqual(w.checks(), []);
  assert.equal(looks >= 3, true);
  const stuck = await world();
  await stuck.bind("forge", "Forge");
  stuck.raw.marks = { behind: () => true, count: () => 1 };
  assert.deepEqual(await stuck.client.botsCheckIn(fields), { served: false });
  assert.deepEqual(stuck.checks(), []);
});
