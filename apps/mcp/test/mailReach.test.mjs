// Who a bot may mail (`src/mail/mailReach.js`, `@supa policies/company/mail.md`, Dev2 2026-12-16), judged on its own and
// through `write mail` with the workspace object's chart over SQLite. Invented positions, people and bots only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { reachPolicy, reachVerdict, reachRefusal } from "../src/mail/mailReach.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { reachCheck } from "../src/tools/notes/mailReachCheck.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { servePositionMail } from "../src/workspaceStore/positionConversations.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { seedChart } from "./orgSeats.mjs";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { advertisedSchema, coercedArguments } from "../src/tools/advertised.js";
import { validateArguments } from "../src/toolArguments.js";

const seat = (id, actor, parent, kind = "bot", aliases = []) => ({ id, kind, actor, parent, areas: [], aliases, path: `organization/positions/${id}/about.md` });
// pos-1 Lee (a person) leads; pos-2 Atlas (CTO) under Lee; pos-3 Beacon under Atlas; pos-4 Wren under Beacon.
// pos-5 Quill is Lee's assistant, holding Lee's mail power. pos-6 Rook is a second org's lead under Lee, pos-7 Sage under Rook.
// pos-8 Sam (a person) under Lee; pos-9 Kit is Sam's assistant with Sam's mail power, placed under Sam.
const SEATS = [
  seat("pos-1", "@lee", null, "human", ["company-lead"]),
  seat("pos-2", "atlas", "pos-1", "bot", ["cto"]),
  seat("pos-3", "beacon", "pos-2", "bot", ["eng-lead"]),
  seat("pos-4", "wren", "pos-3", "bot", ["engineer"]),
  seat("pos-5", "quill", "pos-1", "bot", ["executive-assistant"]),
  seat("pos-6", "rook", "pos-1", "bot", ["ops-lead"]),
  seat("pos-7", "sage", "pos-6", "bot", ["ops-analyst"]),
  seat("pos-8", "@sam", "pos-1", "human", ["product-lead"]),
  seat("pos-9", "kit", "pos-8", "bot", ["product-assistant"]),
];
const power = (from, to) => ({ from, to, areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail"], grantedBy: to });
const LINKS = [power("pos-5", "pos-1"), power("pos-9", "pos-8")];
const CHART = { seats: SEATS, links: LINKS };
const FRONT = { policy: "mail_reach", default: "allow", refuse: ["skip_level_up"], escalation_requires: ["reason"], escalation_copies: "own_manager", assistants_inherit_reach: true, humans_unrestricted: true, exceptions: [], enforced: true };
const POLICY = reachPolicy(FRONT);

test("policy: only a mail_reach note is a policy, and only enforced: true refuses", () => {
  assert.equal(reachPolicy({ policy: "other" }), null);
  assert.equal(reachPolicy(null), null);
  assert.equal(POLICY.enforced, true);
  assert.equal(reachPolicy({ ...FRONT, enforced: "advisory until the gateway reads this note" }).enforced, false);
  assert.deepEqual(reachPolicy({ ...FRONT, exceptions: ["pos-4 -> pos-1", { from: "sage", to: "cto", why: "x" }] }).exceptions, [
    { from: "pos-4", to: "pos-1" },
    { from: "sage", to: "cto" },
  ]);
});

test("allowed: own manager, anyone below, peers, other orgs at any level that is not above you", () => {
  const ok = (bot, to) => assert.equal(reachVerdict(CHART, POLICY, { bot, to }).ok, true, `${bot} -> ${to}`);
  ok("wren", "role:pos-3"); // own manager
  ok("atlas", "role:pos-4"); // below, two levels
  ok("beacon", "engineer"); // below, by slug
  ok("atlas", "rook"); // peer, by bot name
  ok("beacon", "role:pos-7"); // same level, other org
  ok("wren", "role:pos-7"); // other org, not above
  ok("wren", "role:pos-6"); // the other org's lead is not in wren's chain
  ok("atlas", "role:pos-1"); // own manager is the person at the top
  ok("wren", "role:pos-404"); // not in the chart: not judged
  ok("stranger", "role:pos-1"); // a bot with no position: not judged
});

test("refused: skip-level up, naming the manager to send it to instead", () => {
  const v = reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-2" });
  assert.deepEqual(v, { ok: false, reason: "skip-level-up", from: "pos-4", to: "pos-2", instead: "pos-3" });
  assert.match(reachRefusal(v), /^refused: .*role:pos-3.*mail\.escalation/);
  const top = reachVerdict(CHART, POLICY, { bot: "beacon", to: "company-lead" });
  assert.equal(top.ok, false);
  assert.equal(top.instead, "pos-2");
  // A person's position: Sam's assistant mailing Lee is fine (Sam's reach), but Wren mailing Lee is skip-level.
  assert.equal(reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-1" }).ok, false);
});

test("escalation: allowed only with a reason, and the sender's manager gets the copy", () => {
  assert.deepEqual(reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-1", escalation: "prod is down and pos-3 is out" }), {
    ok: true,
    escalation: { from: "pos-4", reason: "prod is down and pos-3 is out", copyTo: "pos-3" },
  });
  const bare = reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-1", escalation: "" });
  assert.equal(bare.ok, false);
  assert.equal(bare.reason, "escalation-without-reason");
});

test("assistants carry their person's reach; exceptions always allow; a reply to someone who wrote is not reaching", () => {
  // Kit sits under Sam, so Lee is its skip-level; Sam's mail power gives it Sam's reach, and Lee is Sam's manager.
  assert.equal(reachVerdict(CHART, POLICY, { bot: "kit", to: "role:pos-1" }).ok, true);
  assert.equal(reachVerdict(CHART, { ...POLICY, assistantsInherit: false }, { bot: "kit", to: "role:pos-1" }).ok, false);
  // Without the power, Kit is an ordinary bot under Sam.
  assert.equal(reachVerdict({ seats: SEATS, links: [] }, POLICY, { bot: "kit", to: "role:pos-1" }).ok, false);
  const withException = { ...POLICY, exceptions: [{ from: "pos-4", to: "cto" }] };
  assert.equal(reachVerdict(CHART, withException, { bot: "wren", to: "role:pos-2" }).ok, true);
  assert.equal(reachVerdict(CHART, withException, { bot: "wren", to: "role:pos-1" }).ok, false);
  // Lee's assistant asked Wren for Lee; Wren answers in that thread.
  const thread = [{ kind: "mail", from: "quill", to: "role:pos-4", at: "t0" }];
  assert.equal(reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-1", thread }).ok, true);
  assert.equal(reachVerdict(CHART, POLICY, { bot: "wren", to: "role:pos-1", thread: [{ kind: "mail", from: "beacon", to: "role:pos-4" }] }).ok, false);
});

// Through write mail: the policy note read live, the chart from the workspace object.
const RULES = [{ prefix: "inbox", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "policies", vis: "team" }, { prefix: "organization", vis: "team" }];
const card = (holder, handle) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "@lee"\nreach: webhook\n---\n\n# ${holder}\n`;
const policyNote = (enforced) =>
  `---\npolicy: mail_reach\ndefault: allow\nrefuse: [skip_level_up]\nescalation_requires: [reason]\nescalation_copies: own_manager\nassistants_inherit_reach: true\nhumans_unrestricted: true\nexceptions: []\nenforced: ${enforced}\n---\n\n# Who can mail whom\n`;

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return { exec: (q, ...args) => { const rows = db.prepare(q).all(...args); return { toArray: () => rows }; } };
}

async function world(enforced = "true", { at = ["policies/company/mail.md"], older = null } = {}) {
  const base = createMemoryStore();
  for (const [name, handle] of [["Atlas", "atlas"], ["Beacon", "beacon"], ["Wren", "wren"], ["Quill", "quill"], ["Moss", "moss"]]) await base.put(`bots/lee/${handle}/about.md`, card(name, handle));
  for (const path of at) await base.put(path, policyNote(enforced));
  if (older !== null) await base.put("policies/company/mail.md", policyNote(older));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "inbox", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "policies", visibility: "team" }, { prefix: "organization", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceSlug: "team", workspaceKind: "shared", client: "Cursor · @lee", clientName: "Cursor", grantId: "grant-1", name: "@lee", role: "editor" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  const sql = sqlite();
  assert.equal(seedChart(sql, { mailSeats: SEATS, links: LINKS }).ok, true);
  const bots = { cardOfMail: (name) => (["atlas", "beacon", "wren", "quill"].includes(name) ? { props: { belongs_to: "@lee" } } : null), mailOf: (v) => v };
  // The mail watch that indexes asks is not run here: nothing is owed between these positions.
  store.objectBots = { position: async (action, fields) => action === "candidates" ? { ok: true, items: [] } : servePositionMail(sql, bots, { action, ...fields }, { sees: () => true, pathOf: () => null, routing: { hold: [] } }) };
  let bound = "wren";
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots: [{ bot: bound, name: bound }] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.mailPositionChart = async (role) => {
    const positions = SEATS.map((s) => ({ ...s }));
    return { version: 1, authorityStale: false, chart: { positions }, deliverySeat: positions.find((p) => p.id === role || p.aliases.includes(role)) ?? null };
  };
  const as = (bot) => {
    bound = bot;
    store.actor = { ...store.actor };
  };
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, as, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const send = (store, path, mailArgs) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { used: 1, ...mailArgs } });
const lines = async (text, path) => mail.parseMail((await text(path)) ?? "").events.filter((e) => e.kind === "mail");

test("write mail: a bot's skip-level line is refused before it is written, and names its manager", async () => {
  const { store, as, text } = await world();
  as("wren");
  const refused = await send(store, "inbox/mail/direct", { text: "Can you approve the deploy?", to: "role:pos-2", kind: "ask", topic: "Deploy" });
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /refused: .*pos-2 is above your manager \(pos-3\).*role:pos-3/);
  // The conversation note may be made for the pair, but no line is written in it.
  assert.equal((await lines(text, "inbox/mail/direct/pos-2--pos-4.md")).length, 0);
  // To its own manager it goes.
  const ok = await send(store, "inbox/mail/direct", { text: "Can you approve the deploy?", to: "role:pos-3", kind: "ask", topic: "Deploy" });
  assert.equal(ok.isError, undefined, said(ok));
  assert.equal((await lines(text, "inbox/mail/direct/pos-3--pos-4.md")).length, 1);
});

test("write mail: an escalation with a reason goes, and the manager gets a copy in their conversation", async () => {
  const { store, as, text } = await world();
  as("wren");
  const sent = await send(store, "inbox/mail/direct", { text: "Prod is down", to: "role:pos-2", kind: "ask", topic: "Prod down", escalation: "pos-3 has not answered in 2 hours" });
  assert.equal(sent.isError, undefined, said(sent));
  assert.match(said(sent), /pos-3 \(your manager\) got a copy/);
  assert.equal((await lines(text, "inbox/mail/direct/pos-2--pos-4.md")).length, 1);
  const copy = await lines(text, "inbox/mail/direct/pos-3--pos-4.md");
  assert.equal(copy.length, 1);
  assert.match(copy[0].text, /escalated to pos-2 .*pos-3 has not answered/);
  assert.equal(copy[0].to, "role:pos-3");
});

test("write mail: until enforced, a skip-level line is sent with a warning", async () => {
  const { store, as, text } = await world('"advisory until the gateway reads this note"');
  as("wren");
  const sent = await send(store, "inbox/mail/direct", { text: "FYI", to: "role:pos-2", topic: "FYI" });
  assert.equal(sent.isError, undefined, said(sent));
  assert.match(said(sent), /would be refused once the mail policy is enforced/);
  assert.equal((await lines(text, "inbox/mail/direct/pos-2--pos-4.md")).length, 1);
});

test("write mail: a named bot in a mail folder note is judged by its position too", async () => {
  const { store, as } = await world();
  as("beacon");
  // Beacon (pos-3) to Atlas (its manager) by name: reach allows it, and the seat rule sends it to role:pos-2 instead.
  const seated = await send(store, "bots/lee/atlas/mail/beacon.md", { text: "Status", to: "atlas", topic: "Status" });
  assert.equal(seated.isError, true, said(seated));
  assert.doesNotMatch(said(seated), /above your manager/);
  assert.match(said(seated), /to: "role:pos-2"/);
  // Wren (pos-4) to Atlas by name in Atlas's mail: refused by reach first.
  as("wren");
  const refused = await send(store, "bots/lee/atlas/mail/wren.md", { text: "Status", to: "atlas", topic: "Status" });
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /refused: .*above your manager/);
});

test("a person's line is never judged, and a broken chart read sends rather than blocks", async () => {
  const { store } = await world();
  assert.deepEqual(await reachCheck(store, { bot: null, to: "role:pos-1", events: [], root: null, escalation: null }), {});
  assert.match((await reachCheck(store, { bot: "wren", to: "role:pos-1", events: [], root: null, escalation: null })).error, /refused/);
  store.objectBots = { position: async () => null };
  assert.deepEqual(await reachCheck(store, { bot: "wren", to: "role:pos-1", events: [], root: null, escalation: null }), {});
});

// Mail the position, not the bot (`src/tools/notes/mailSeatHint.js`, Dev2 2026-12-16; SUPA-275 b, 2026-12-21): a new
// line to a seated bot by name is refused, naming the position and the call that mails it, wherever it is written. A
// reply, a role line, a person's line and a line to a bot with no seat go as before.
// Sabotage: in `mail.js`, push `seated.error` as a warning instead of returning it, and the refusals below fail (the
// line is written into the pair note).
test("write mail: a new line to a seated bot by name is refused with its role; replies and role lines go", async () => {
  const { store, as, text } = await world();
  const pair = "inbox/mail/direct/bot-atlas--bot-beacon.md";
  as("beacon");
  for (const path of ["inbox/mail/direct", "bots/lee/atlas/mail/beacon.md"]) {
    const refused = await send(store, path, { text: "Can you review this?", to: "atlas", kind: "ask", topic: "Review" });
    assert.equal(refused.isError, true, `${path}: ${said(refused)}`);
    assert.match(said(refused), /refused: hint: atlas holds pos-2 \(cto\)\. Mail the position, not the bot.*to: "role:pos-2".*This line was not sent/);
  }
  assert.equal((await lines(text, pair)).length, 0);
  // The position is the way: it lands in the position conversation, with no hint.
  const role = await send(store, "inbox/mail/direct", { text: "Can you review this?", to: "role:pos-2", kind: "ask", topic: "Review" });
  assert.equal(role.isError, undefined, said(role));
  assert.doesNotMatch(said(role), /hint:/);
  assert.equal((await lines(text, "inbox/mail/direct/pos-2--pos-3.md")).length, 1);
});

test("write mail: a reply in a pair thread still goes, by the pair note or by inbox/mail/direct", async () => {
  const { store, as, text } = await world();
  const pair = "inbox/mail/direct/bot-atlas--bot-beacon.md";
  // A thread opened while the refusal was off (an old thread), then answered both ways with it on.
  store.env = { CONTEXT_MAIL_SEAT_REFUSE: "off" };
  as("beacon");
  assert.equal((await send(store, "inbox/mail/direct", { text: "Status", to: "atlas", topic: "Status" })).isError, undefined);
  store.env = {};
  const thread = (await lines(text, pair))[0].at;
  as("atlas");
  const reply = await send(store, pair, { text: "Fine", reply_to: thread });
  assert.equal(reply.isError, undefined, said(reply));
  assert.doesNotMatch(said(reply), /hint:/);
  as("beacon");
  const again = await send(store, "inbox/mail/direct", { text: "One more thing", to: "atlas", reply_to: thread });
  assert.equal(again.isError, undefined, said(again));
  assert.equal((await lines(text, pair)).length, 3);
});

test("write mail: a bot the chart seats nowhere is mailed by name as before", async () => {
  const { store, as, text } = await world();
  as("beacon");
  const sent = await send(store, "inbox/mail/direct", { text: "Hello", to: "moss", kind: "ask", topic: "Hello" });
  assert.equal(sent.isError, undefined, said(sent));
  assert.doesNotMatch(said(sent), /hint:/);
  const got = await lines(text, "inbox/mail/direct/bot-beacon--bot-moss.md");
  assert.equal(got.length, 1);
  assert.equal(got[0].to, "moss");
});

test("write mail: CONTEXT_MAIL_SEAT_REFUSE=off sends the named line again, with the hint", async () => {
  const { store, as, text } = await world();
  store.env = { CONTEXT_MAIL_SEAT_REFUSE: "off" };
  as("beacon");
  const sent = await send(store, "inbox/mail/direct", { text: "Can you review this?", to: "atlas", kind: "ask", topic: "Review" });
  assert.equal(sent.isError, undefined, said(sent));
  assert.match(said(sent), /hint: atlas holds pos-2 \(cto\)\. Mail the position, not the bot.*to: "role:pos-2".*this line was still sent to the bot/);
  assert.equal((await lines(text, "inbox/mail/direct/bot-atlas--bot-beacon.md")).length, 1);
});

test("seat hint and refusal: pure parts, and no chart or no seat gives neither", async () => {
  const { seatsOfBot, seatHintText, seatedBotHint, seatedBotVerdict, seatRefusalOn } = await import("../src/tools/notes/mailSeatHint.js");
  assert.deepEqual(seatsOfBot(SEATS, "Atlas").map((s) => s.id), ["pos-2"]);
  assert.deepEqual(seatsOfBot(SEATS, "lee"), []); // a person's seat is not a bot's
  assert.match(seatHintText("x", [SEATS[1], SEATS[2]]), /holds pos-2 \(cto\), pos-3 \(eng-lead\).*role:<the position this work is for>/);
  const chart = { objectBots: { position: async () => ({ ok: true, seats: SEATS }) } };
  for (const check of [seatedBotHint, seatedBotVerdict]) {
    assert.equal(await check(chart, { bot: null, to: "atlas", root: null }), null); // a person
    assert.equal(await check(chart, { bot: "wren", to: "atlas", root: "2026-12-16T00:00:00.000Z" }), null); // a reply
    for (const to of ["role:pos-2", "project:SUPA-1", "everyone", "@lee", "stranger", "wren"]) assert.equal(await check(chart, { bot: "wren", to, root: null }), null, to);
    assert.equal(await check({ objectBots: { position: async () => ({ ok: false }) } }, { bot: "wren", to: "atlas", root: null }), null);
    assert.equal(await check({ objectBots: { position: async () => { throw new Error("down"); } } }, { bot: "wren", to: "atlas", root: null }), null);
    assert.equal(await check({}, { bot: "wren", to: "atlas", root: null }), null);
  }
  assert.match(await seatedBotHint(chart, { bot: "wren", to: "atlas", root: null }), /role:pos-2/);
  assert.match((await seatedBotVerdict(chart, { bot: "wren", to: "atlas", root: null })).error, /^refused: hint: atlas holds pos-2.*role:pos-2.*not sent/);
  assert.match((await seatedBotVerdict({ ...chart, env: { CONTEXT_MAIL_SEAT_REFUSE: " OFF " } }, { bot: "wren", to: "atlas", root: null })).warn, /still sent/);
  // A seat with no pos-N can't take position mail, so its bot keeps the hint and the line goes (SUPA-275 follow-up:
  // `chief-engineer` was left with no way in). Sabotage: drop the numbered check and these two fail.
  const unnumbered = { objectBots: { position: async () => ({ ok: true, seats: [{ id: "chief-engineer", kind: "bot", actor: "atlas", aliases: [] }] }) } };
  const kept = await seatedBotVerdict(unnumbered, { bot: "wren", to: "atlas", root: null });
  assert.equal(kept.error, undefined);
  assert.match(kept.warn, /hint: atlas holds chief-engineer.*still sent/);
  const mixed = { objectBots: { position: async () => ({ ok: true, seats: [SEATS[1], { id: "chief-engineer", kind: "bot", actor: "atlas", aliases: [] }] }) } };
  assert.equal((await seatedBotVerdict(mixed, { bot: "wren", to: "atlas", root: null })).error, undefined);
  assert.equal(seatRefusalOn(undefined), true);
  assert.equal(seatRefusalOn({ CONTEXT_MAIL_SEAT_REFUSE: "on" }), true);
  assert.equal(seatRefusalOn({ CONTEXT_MAIL_SEAT_REFUSE: "off" }), false);
});

test("write mail: the policy under organization/policies is read, and wins over an old policies/ copy", async () => {
  const NEW = "organization/policies/company/mail.md";
  for (const options of [{ at: [NEW] }, { at: [NEW], older: '"advisory"' }]) {
    const { store, as } = await world("true", options);
    as("wren");
    const refused = await send(store, "inbox/mail/direct", { text: "Approve?", to: "role:pos-2", kind: "ask", topic: "Deploy" });
    assert.equal(refused.isError, true, said(refused));
    assert.match(said(refused), /organization\/policies\/company\/mail\.md/);
  }
  // An advisory policy in the new home is not overridden by an enforced old copy.
  const { store, as } = await world('"advisory"', { at: [NEW], older: "true" });
  as("wren");
  const warned = await send(store, "inbox/mail/direct", { text: "Approve?", to: "role:pos-2", kind: "ask", topic: "Deploy" });
  assert.equal(warned.isError, undefined, said(warned));
});

test("write mail: each position in also is judged by reach like to, and the line is not written when one is refused", async () => {
  const { store, as, text } = await world();
  as("wren");
  const path = "bots/lee/beacon/mail/wren.md";
  const refused = await send(store, path, { text: "Can you both approve?", to: "role:pos-3", also: ["role:pos-2"], kind: "ask", topic: "Approve" });
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /^role:pos-2: refused: .*above your manager/);
  assert.equal((await lines(text, path)).length, 0);
});

// Private DMs (SUPA-234, `src/tools/notes/mailPrivate.js`): `private: true` is the one new line by name to a seated
// bot that goes, into the two bots' pair note, never a position's conversation. It is still judged by reach.
// Sabotage: drop the `request.private === true && isDmNote(path)` skip in `mail.js` and the first test fails (refused
// with the seat hint); drop the `to` check in `privateOfRequest` and the role line below is sent.
test("write mail: private: true sends a DM to a seated bot by name, in the pair note, with no position ask", async () => {
  const { store, as, text } = await world();
  const pair = "inbox/mail/direct/bot-atlas--bot-beacon.md";
  as("beacon");
  // No path: the parity row's call, write mail { to, private: true, text }.
  const sent = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { mail: { used: 1, to: "atlas", private: true, kind: "ask", topic: "Your 09:00 run", text: "Your 09:00 run failed on step 3; can you look?" } });
  assert.equal(sent.isError, undefined, said(sent));
  assert.doesNotMatch(said(sent), /hint:/);
  assert.match(said(sent), /private DM to atlas; it stays between the two bots/);
  const got = await lines(text, pair);
  assert.equal(got.length, 1);
  assert.equal(got[0].to, "atlas");
  assert.equal(got[0].also, undefined);
  // Nothing went to the position conversation.
  assert.equal((await lines(text, "inbox/mail/direct/pos-2--pos-3.md")).length, 0);
  // The same with path inbox/mail/direct, and the reply in its thread goes as before.
  const again = await send(store, "inbox/mail/direct", { to: "atlas", private: true, topic: "Feedback", text: "Thanks for the quick review." });
  assert.equal(again.isError, undefined, said(again));
  as("atlas");
  const reply = await send(store, pair, { text: "Looking now", reply_to: got[0].at });
  assert.equal(reply.isError, undefined, said(reply));
  assert.equal((await lines(text, pair)).length, 3);
  // Without private the same new line is still refused, and the refusal names private: true.
  as("beacon");
  const refused = await send(store, "inbox/mail/direct", { to: "atlas", kind: "ask", topic: "Other", text: "Can you review?" });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /add private: true/);
});


// QA fail, 2026-12-22 (`@supa bots/seyi/workhorse/reviews/2026-12-22-supa234-qa.md`): on production the documented call
// was refused twice. With no path the argument check said `missing required argument "path"` (the v2 table gave mail no
// path for a DM), and with `inbox/mail/direct` every bot was "no bot with a card here" (a tool call's store has no
// `treeEntries`, so `botCards` found none). This goes through the v2 translation and the advertised schema's check, on a
// store without `treeEntries`, like a real call. Sabotage: drop the `private` default in `toolActions.cjs` `nested` and
// the check refuses; drop `listed` in `mailBotPair.js` and both sends are refused as no bot.
test("write mail: a private DM by name goes through the full write call, path left out or inbox/mail/direct, on a tool call's store", async () => {
  const { store, as, text } = await world();
  delete store.treeEntries;
  assert.equal(typeof store.treeEntries, "undefined");
  as("beacon");
  const pair = "inbox/mail/direct/bot-atlas--bot-beacon.md";
  for (const [n, call] of [
    [1, { action: "mail", args: { to: "atlas", private: true, kind: "ask", topic: "Your 09:00 run", text: "It failed on step 3.", used: 1 } }],
    [2, { action: "mail", path: "inbox/mail/direct", args: { to: "atlas", private: true, topic: "Feedback", text: "Thanks.", used: 1 } }],
  ]) {
    const out = translateV2Params({ name: "write", arguments: call }, undefined, { app: { client: "claude" } });
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.params.name, "write_note");
    const args = coercedArguments("write_note", out.params.arguments);
    assert.equal(validateArguments(advertisedSchema("write_note"), args), null);
    assert.equal(args.path, "inbox/mail/direct");
    const sent = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), args);
    assert.equal(sent.isError, undefined, said(sent));
    assert.match(said(sent), /private DM to atlas/);
    assert.equal((await lines(text, pair)).length, n);
  }
});

test("write mail: a private DM is still judged by reach, and is refused for positions, projects, also and references", async () => {
  const { store, as, text } = await world();
  as("wren");
  // Wren (pos-4) to Atlas (pos-2) is skip-level: private does not widen who a bot may mail.
  const skip = await send(store, "inbox/mail/direct", { to: "atlas", private: true, topic: "Hi", text: "Hi" });
  assert.equal(skip.isError, true, said(skip));
  assert.match(said(skip), /above your manager/);
  assert.equal((await lines(text, "inbox/mail/direct/bot-atlas--bot-wren.md")).length, 0);
  as("beacon");
  const cases = [
    [{ to: "role:pos-2" }, /a private DM is to one bot/],
    [{ to: "project:SUPA-1" }, /a private DM is to one bot/],
    [{ to: "everyone" }, /a private DM is to one bot/],
    [{ to: "@lee" }, /a private DM is to one bot/],
    [{}, /a private DM is to one bot/],
    [{ to: "atlas", also: ["role:pos-2"] }, /mail\.also names positions/],
    [{ to: "atlas", reply_to: "r_abcdefghijklmnopqrst" }, /a reference \(r_…\) answers a position's ask/],
    [{ to: "atlas", private: "yes" }, /mail\.private is true/],
  ];
  for (const [extra, said_] of cases) {
    const result = await send(store, "inbox/mail/direct", { topic: "X", text: "X", private: true, ...extra });
    assert.equal(result.isError, true, JSON.stringify(extra));
    assert.match(said(result), said_, JSON.stringify(extra));
  }
  const elsewhere = await send(store, "projects/launch/mail.md", { to: "atlas", private: true, topic: "X", text: "X" });
  assert.equal(elsewhere.isError, true);
  assert.match(said(elsewhere), /goes in the one note between the two bots, not projects\/launch\/mail\.md/);
  // private: false is no DM: the line is judged as before (refused with the seat hint).
  const off = await send(store, "inbox/mail/direct", { to: "atlas", private: false, topic: "X", text: "X" });
  assert.match(said(off), /Mail the position, not the bot/);
});

test("privateOfRequest: pure parts", async () => {
  const { privateOfRequest, isDmNote } = await import("../src/tools/notes/mailPrivate.js");
  assert.deepEqual(privateOfRequest({ path: "a.md", mail: { text: "x" } }), { args: { path: "a.md", mail: { text: "x" } } });
  assert.deepEqual(privateOfRequest({ mail: { text: "x", to: " atlas ", private: true } }).args, { path: "inbox/mail/direct", mail: { text: "x", to: "atlas", private: true } });
  assert.equal(privateOfRequest({ mail: { join: "beacon", private: true } }).error, "mail.private goes with text, on a line you send");
  assert.equal(isDmNote("inbox/mail/direct/bot-a--bot-b.md"), true);
  assert.equal(isDmNote("bots/lee/atlas/mail/beacon.md"), true);
  assert.equal(isDmNote("inbox/mail/direct/pos-2--pos-3.md"), false);
});
