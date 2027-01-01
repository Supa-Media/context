/**
 * "How this organization works" in orient (`src/orient/orgGuide.js`; Dev2, 2026-12-16): a bot's positions, powers,
 * the mail rules and where lessons go, read from the position notes and the policy notes on every orient, for any
 * organization that has a chart and nothing for one that has none. The organization, people and bots are invented.
 *
 * ## Sabotage record
 *
 * Reading the chart once and caching it (a module-level `let chart`) fails "a changed position shows on the next
 * orient". Listing every link's powers without `assistantsWithPower` fails "a revoked or expired power is not
 * listed". Dropping the `since` filter in `orgGuideText` fails "only what moved since the last check-in is flagged".
 */
import { chooseAreas } from "./helpers/areasOn.mjs";
import assert from "node:assert/strict";
import { cardRead } from "./cardRead.mjs";
import { test } from "node:test";

import { ORG_GUIDE_REVISION, orgChangedLine, orgCheckIn, orgGuideSection, orgGuideText, orgRefreshDue, powersHeld, seatsHeldBy } from "../src/orient/orgGuide.js";
import { toolOrient } from "../src/orient/tool.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const EARLIER = Date.parse("2026-12-16T08:00:00Z");
const LATER = Date.parse("2026-12-16T10:00:00Z");

const SEATS = [
  { id: "pos-1", kind: "human", actor: "user-ada", parent: null, areas: ["areas/company"], path: "organization/positions/founder/about.md", aliases: ["founder"], title: "Founder", since: EARLIER },
  { id: "pos-2", kind: "bot", actor: "wren", parent: "pos-1", areas: [], path: "organization/positions/chief-of-staff/about.md", aliases: ["chief-of-staff"], title: "Chief of staff", since: EARLIER },
  { id: "pos-3", kind: "bot", actor: "kite", parent: "pos-2", areas: ["areas/ops"], path: "organization/positions/ops-lead/about.md", aliases: ["ops-lead"], title: "Ops lead", since: EARLIER },
  { id: "pos-4", kind: "bot", actor: null, parent: "pos-3", areas: [], path: "organization/positions/ops-analyst/about.md", aliases: ["ops-analyst"], since: EARLIER },
];
const LINKS = [{ from: "pos-2", to: "pos-1", powers: ["mail", "routine"], grantedBy: "pos-1", expiresAt: null }];
const chartOf = (seats = SEATS, links = LINKS, publishedAt = EARLIER, version = 4) => ({ seats, links, publishedAt, version });

test("a bot's positions say its manager, its reports, its areas and its folder; a person's account is never named", () => {
  const chart = chartOf();
  const out = orgGuideText(chart, seatsHeldBy(SEATS, { bots: ["Kite"] }), { now: NOW });
  assert.match(out, /^## How this organization works/);
  assert.match(out, /Read from this workspace's position notes/);
  assert.match(out, /\*\*pos-3 Ops lead\*\*\n  - reports to pos-2 Chief of staff \(held by wren\)/);
  assert.match(out, /reporting to it: pos-4 ops-analyst \(vacant\)/);
  assert.match(out, /areas: `areas\/ops\/`/);
  assert.match(out, /its folder: `organization\/positions\/ops-lead\/`/);
  // The founder reads as "a person", never by account id.
  const wren = orgGuideText(chart, seatsHeldBy(SEATS, { bots: ["wren"] }), { now: NOW });
  assert.match(wren, /reports to pos-1 Founder \(held by a person\)/);
  assert.doesNotMatch(wren, /user-ada/);
});

test("a changed position shows on the next orient: the chart is read on every call", async () => {
  let chart = { mailSeats: SEATS, links: LINKS, publishedBy: { at: EARLIER } };
  const store = {
    objectReading: { home: "object", workspaceId: "ws-x", scope: "team", userId: "user-of-bot", client: { readDecision: async () => ({ ok: true, decision: { version: 4, record: chart } }) } },
  };
  const before = await orgGuideSection(store, { bots: ["kite"], now: NOW });
  assert.match(before, /pos-3 Ops lead/);
  // The owner moves kite to the analyst seat and republishes.
  chart = {
    mailSeats: SEATS.map((s) => (s.id === "pos-3" ? { ...s, actor: "nova", since: LATER } : s.id === "pos-4" ? { ...s, actor: "kite", since: LATER } : s)),
    links: LINKS,
    publishedBy: { at: LATER },
  };
  const after = await orgGuideSection(store, { bots: ["kite"], since: EARLIER + 1, now: NOW });
  assert.doesNotMatch(after, /\*\*pos-3 Ops lead\*\*/);
  assert.match(after, /\*\*pos-4 ops-analyst\*\*\n  - reports to pos-3 Ops lead \(held by nova\)/);
  assert.match(after, /### Changed since your last check-in \(2026-12-16T08:00:00Z\)\n- You now hold pos-4 ops-analyst \(since 2026-12-16T10:00:00Z\)\.\n- The owner changed the chart's decision grants at 2026-12-16T10:00:00Z/);
});

test("only what moved since the last check-in is flagged, and nothing without one", () => {
  const out = orgGuideText(chartOf(), seatsHeldBy(SEATS, { bots: ["kite"] }), { since: LATER, now: NOW });
  assert.doesNotMatch(out, /Changed since/);
  assert.doesNotMatch(orgGuideText(chartOf(), seatsHeldBy(SEATS, { bots: ["kite"] }), { since: null, now: NOW }), /Changed since/);
  const edited = [{ path: "policies/mail.md", mail: true, enforced: false, uploaded: new Date(LATER) }];
  assert.match(orgGuideText(chartOf(), [], { since: EARLIER + 1, policies: edited, now: NOW }), /`policies\/mail\.md` changed at 2026-12-16T10:00:00Z: read it again\./);
});

test("assistant powers are listed for the person they serve, and a revoked or expired power is not", () => {
  const mine = seatsHeldBy(SEATS, { bots: ["wren"] });
  const out = orgGuideText(chartOf(), mine, { now: NOW });
  assert.match(out, /### Acting for others\n- For pos-1 Founder \(held by a person\): mail, routine/);
  assert.match(out, /- mail: their position mail comes to you/);
  assert.match(out, /- routine: cast one vote/);
  assert.deepEqual(powersHeld(SEATS, [{ ...LINKS[0], revoked: true }], mine, NOW), []);
  assert.deepEqual(powersHeld(SEATS, [{ ...LINKS[0], expiresAt: NOW - 1 }], mine, NOW), []);
  // A bot that holds no link gets no section.
  assert.doesNotMatch(orgGuideText(chartOf(), seatsHeldBy(SEATS, { bots: ["kite"] }), { now: NOW }), /Acting for others/);
});

test("the mail rules name the org's own mail policy when it has one, and say so when it has none", () => {
  const mine = seatsHeldBy(SEATS, { bots: ["kite"] });
  const policies = [
    { path: "policies/team/mail.md", mail: true, enforced: true, uploaded: null },
    { path: "policies/team/spending.md", mail: false, enforced: false, uploaded: null },
  ];
  const out = orgGuideText(chartOf(), mine, { policies, now: NOW });
  assert.match(out, /This organization's mail policy: `policies\/team\/mail\.md` \(enforced: a line it does not allow is refused\)/);
  assert.match(out, /path: "inbox\/mail\/direct", args: \{ to: "role:<pos-N or slug>"/);
  assert.match(out, /reply_to: "r_…"/);
  assert.match(out, /to: "project:<id>", text, topic \} \}, with no path, writes there, addressed to the project's owner position/);
  assert.match(out, /### Other policies\n.*\n- `policies\/team\/spending\.md`/);
  assert.match(orgGuideText(chartOf(), mine, { policies: [{ ...policies[0], enforced: false }], now: NOW }), /advisory: a line it does not allow is sent with a warning/);
  assert.match(orgGuideText(chartOf(), mine, { now: NOW }), /has no mail policy note/);
  assert.match(out, /### Where lessons go\n- What you learn in a position belongs to the position/);
});

test("a workspace with no positions, or a public connection, gets nothing", async () => {
  const none = { objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: false, reason: "missing" }) } } };
  assert.equal(await orgGuideSection(none, { bots: ["kite"] }), "");
  assert.equal(await orgGuideSection({}, { bots: ["kite"] }), "");
  const some = { objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: true, decision: { version: 1, record: { mailSeats: SEATS, links: [] } } }) } } };
  assert.equal(await orgGuideSection(some, { bots: ["kite"], scope: "public" }), "");
  // A bot outside the chart in an org that has one still learns the rules, and that it holds no position.
  assert.match(await orgGuideSection(some, { bots: ["stray"], who: "Stray" }), /The chart gives Stray no position/);
});

test("a cheap check-in gets one line when the chart moved for it, and none otherwise", async () => {
  const store = (seats, at) => ({ objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: true, decision: { version: 2, record: { mailSeats: seats, links: [], publishedBy: { at } } } }) } } });
  assert.equal(await orgChangedLine(store(SEATS, EARLIER), "kite", LATER, "orient { for: \"Kite\" }"), null);
  assert.equal(await orgChangedLine(store(SEATS, EARLIER), "kite", null, "x"), null);
  const moved = SEATS.map((s) => (s.id === "pos-4" ? { ...s, actor: "kite", since: LATER } : s));
  assert.match(await orgChangedLine(store(moved, LATER), "kite", EARLIER + 1, 'orient { for: "Kite" }'), /changed since your last check-in: you now hold pos-4 ops-analyst\. orient \{ for: "Kite" \} says/);
  assert.match(await orgChangedLine(store(SEATS, LATER), "kite", EARLIER + 1, "x"), /the owner changed the chart's decision grants/);
});

test("orient { for } carries the section, flagged against the bot's previous check-in, and a bot with no area still gets it", async () => {
  const base = createMemoryStore();
  await chooseAreas(base);
  const notes = {
    "organization/positions/ops-lead/about.md": "---\npos: pos-3\n---\n# Ops lead\n",
    "organization/policies/team/mail.md": "---\npolicy: mail_reach\nenforced: true\n---\n# Mail\n",
    // The old top-level copy of the same policy is ignored once the new home holds it.
    "policies/team/mail.md": "---\npolicy: mail_reach\nenforced: false\n---\n# Mail\n",
    "policies/team/spending.md": "---\narea: team\n---\n# Spending\n",
  };
  for (const [key, text] of Object.entries(notes)) await base.put(key, text);
  const folders = [{ prefix: "organization", visibility: "team" }, { prefix: "policies", visibility: "team" }];
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders, notes: [] },
    async setAccess() {
      return { ok: true, version: 2 };
    },
  });
  store.actor = { workspaceId: "ws-x", workspaceKind: "shared", role: "editor", userId: "user-of-bot", grantId: "grant-1" };
  store.treeEntries = async () => (await base.list({})).objects;
  const moved = SEATS.map((s) => (s.id === "pos-3" ? { ...s, since: LATER } : s));
  const client = {
    readDecision: async () => ({ ok: true, decision: { version: 5, record: { mailSeats: moved, links: [], publishedBy: { at: LATER } } } }),
    mail: { bound: async () => ({ served: true, bots: [{ bot: "kite", name: "Kite" }] }) },
  };
  store.objectReading = { home: "object", workspaceId: "ws-x", scope: "team", userId: "user-of-bot", client };
  let checks = 0;
  store.treeFacts = cardRead({}, store.treeFacts);
  store.objectBots = { check: async () => ((checks += 1), { items: [], previousAt: EARLIER, cursor: 1 }) };
  const rules = [{ prefix: "organization", vis: "team" }, { prefix: "policies", vis: "team" }];
  const out = (await toolOrient(store, "team", rules, new PrivacyOverrides(), { for: "Kite" })).content.map((part) => part.text).join("\n");
  assert.equal(checks, 1);
  assert.match(out, /No area this connection can see names Kite/);
  assert.match(out, /## How this organization works/);
  assert.match(out, /- You now hold pos-3 Ops lead \(since 2026-12-16T10:00:00Z\)\./);
  assert.match(out, /This organization's mail policy: `organization\/policies\/team\/mail\.md` \(enforced/);
  assert.doesNotMatch(out, /[^/]policies\/team\/mail\.md/);
  assert.match(out, /`policies\/team\/spending\.md`/);
  assert.match(out, /its folder: `organization\/positions\/ops-lead\/`/);
  // A card that could not be read: the same page, no check-in, and the line that says so.
  store.treeFacts = async () => ({ served: false });
  store.actor = { ...store.actor };
  for (const args of [{ for: "Kite" }, { about: "for Kite" }]) {
    const page = (await toolOrient(store, "team", rules, new PrivacyOverrides(), args)).content.map((part) => part.text).join("\n");
    assert.match(page, /No area this connection can see names Kite/);
    assert.match(page, /\n\nCouldn't read this bot's card, so it isn't checked in\. Try again in a minute\.$/);
    assert.equal(checks, 1, "no second check-in");
  }
});

// Dev2, 2026-12-16: "can we just force a full refresh, a full orient?" A seated bot whose last check-in is older than
// the chart's last publish or the guide's revision gets the full orient on its next check-in, once.
test("a refresh is due for a seated bot when the chart or the guide changed since its last check-in, and only then", async () => {
  const store = (seats, at) => ({ objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: true, decision: { version: 2, record: { mailSeats: seats, links: [], publishedBy: { at } } } }) } } });
  const old = EARLIER - 1;
  assert.equal(await orgRefreshDue(store(SEATS, EARLIER), "kite", LATER, old), false); // nothing changed since
  assert.equal(await orgRefreshDue(store(SEATS, LATER), "kite", EARLIER, old), true); // grants republished
  assert.equal(await orgRefreshDue(store(SEATS, EARLIER), "kite", LATER, NOW), true); // the guide's rules changed
  assert.equal(await orgRefreshDue(store(SEATS, LATER), "stray", EARLIER, NOW), false); // holds no seat
  assert.equal(await orgRefreshDue(store(SEATS, LATER), "kite", null, NOW), false); // first check-in: already full
  assert.equal(await orgRefreshDue({}, "kite", EARLIER, NOW), false); // no chart
  // A handover is a saved position note, with no publish: the new holder still gets the full orient once.
  const handed = SEATS.map((s) => (s.id === "pos-4" ? { ...s, actor: "kite", since: LATER } : s));
  assert.equal(await orgRefreshDue(store(handed, EARLIER), "kite", EARLIER + 1, old), true);
  assert.equal(await orgRefreshDue(store(handed, EARLIER), "kite", LATER + 1, old), false);
  assert.ok(Number.isFinite(ORG_GUIDE_REVISION));
});

function seatedWorld(previousAt) {
  const base = createMemoryStore();
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "organization", visibility: "team" }], notes: [] },
    async setAccess() {
      return { ok: true, version: 2 };
    },
  });
  store.actor = { workspaceId: "ws-x", workspaceKind: "shared", role: "editor", userId: "user-of-bot", grantId: "grant-1" };
  store.treeEntries = async () => (await base.list({})).objects;
  const client = {
    readDecision: async () => ({ ok: true, decision: { version: 5, record: { mailSeats: SEATS, links: [], publishedBy: { at: EARLIER } } } }),
    mail: { bound: async () => ({ served: true, bots: [{ bot: "kite", name: "Kite" }] }) },
  };
  store.objectReading = { home: "object", workspaceId: "ws-x", scope: "team", userId: "user-of-bot", client };
  store.treeFacts = cardRead({}, store.treeFacts);
  store.objectBots = { check: async () => ({ items: [], previousAt, cursor: 1 }) };
  return store;
}
const said = (result) => result.content.map((part) => part.text).join("\n");
const RULES = [{ prefix: "organization", vis: "team" }];

test("a check-in from before the guide's revision gets the full orient with the org section; after it, one line", async () => {
  const before = said(await toolOrient(seatedWorld(ORG_GUIDE_REVISION - 60_000), "team", RULES, new PrivacyOverrides(), { for: "Kite", check: true }));
  assert.match(before, /## How this organization works/);
  assert.match(before, /### Where lessons go/);
  // A minute ago: after the revision, and inside the 6-hour gap after which any check-in is answered in full. A fixed
  // REVISION + 60 s went red for every pull request once the wall clock passed REVISION + 6 h (Dec 17).
  const recent = Date.now() - 60_000;
  assert.ok(recent > ORG_GUIDE_REVISION);
  const after = said(await toolOrient(seatedWorld(recent), "team", RULES, new PrivacyOverrides(), { for: "Kite", check: true }));
  assert.doesNotMatch(after, /## How this organization works/);
  assert.match(after, /Nothing new/);
});

test("orient { about: \"org\" } is the org section alone, for a bot runner's first call", async () => {
  const out = said(await toolOrient(seatedWorld(ORG_GUIDE_REVISION + 60_000), "team", RULES, new PrivacyOverrides(), { about: "org" }));
  assert.match(out, /^## How this organization works/);
  assert.match(out, /### Mail\n/);
  assert.match(out, /### Where lessons go/);
  const store = seatedWorld(null);
  store.objectReading.client.mail.bound = async () => ({ served: true, bots: [] });
  assert.match(said(await toolOrient(store, "team", RULES, new PrivacyOverrides(), { about: "org" })), /No position note seats this connection's bots/);
});

// @supa, 2026-12-24: the org section listed the whole tree, ten thousand keys, to read the policies.
// Sabotage: drop `POLICIES_ROOTS` from either `visibleEntries` call in `orient/tool.js` → the whole tree is asked.
test("the org section lists the policies' folders alone where the listing can narrow", async () => {
  const store = seatedWorld(ORG_GUIDE_REVISION + 60_000);
  const whole = store.treeEntries;
  const asked = [];
  store.treeEntries = async () => {
    asked.push("whole");
    return await whole();
  };
  store.treeEntriesUnder = async (folders) => {
    asked.push(folders);
    return (await whole()).filter(({ key }) => folders.some((folder) => key.startsWith(`${folder}/`)));
  };
  const narrow = said(await toolOrient(store, "team", RULES, new PrivacyOverrides(), { about: "org" }));
  assert.ok(!asked.includes("whole"), JSON.stringify(asked));
  assert.ok(asked.some((folders) => Array.isArray(folders) && folders.includes("organization/policies") && folders.includes("policies")));
  assert.equal(narrow, said(await toolOrient(seatedWorld(ORG_GUIDE_REVISION + 60_000), "team", RULES, new PrivacyOverrides(), { about: "org" })));
});

// Seyi, 2026-12-26: "is it possible to make projects automatically get new rule changes?"
// Sabotage: drop `rulesLine` from `orgCheckIn`, or its `since` filter → fails.
test("a seated bot's ordinary check-in names the policies changed since its last one, and only those", async () => {
  const store = { objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: true, decision: { version: 2, record: { mailSeats: SEATS, links: [], publishedBy: { at: EARLIER } } } }) } } };
  const entry = (key, at) => ({ key, uploaded: new Date(at) });
  const policies = async () => [entry("organization/policies/team/merge.md", LATER), entry("organization/policies/team/spending.md", EARLIER), entry("policies/team/merge.md", LATER)];
  const check = (bot, since, read = policies) => orgCheckIn(store, bot, since, "orient", EARLIER - 1, read);
  const told = await check("kite", EARLIER + 1);
  assert.equal(told.refresh, false);
  assert.match(told.line, /^Rules changed since your last check-in: `organization\/policies\/team\/merge\.md`\. Read each/);
  assert.match(told.line, /wins over an older line in a project note/);
  assert.match(told.line, /never clears a hold, a failed check or QA, an open objection, a yes a named person still owes, or a change that has to go in first/);
  assert.equal((await check("kite", LATER)).line, null); // told once
  assert.equal((await check("stray", EARLIER + 1)).line, null); // holds no seat
  assert.equal((await check("kite", EARLIER + 1, null)).line, null); // can't list the folders alone
  assert.equal((await check("kite", EARLIER + 1, async () => { throw new Error("down"); })).line, null);
});

test("the org section names policies changed in the last day where there is no last check-in", () => {
  const at = (hours) => new Date(NOW - hours * 3_600_000);
  const policies = [
    { path: "organization/policies/team/merge.md", mail: false, enforced: false, uploaded: at(2) },
    { path: "organization/policies/team/old.md", mail: false, enforced: false, uploaded: at(25) },
  ];
  const mine = seatsHeldBy(SEATS, { bots: ["kite"] });
  const news = /### Rules changed in the last day\n.*\n- `organization\/policies\/team\/merge\.md` changed at 2026-12-16T10:00:00Z\n\n/;
  assert.match(orgGuideText(chartOf(), mine, { policies, now: NOW, ruleNews: true }), news);
  assert.doesNotMatch(orgGuideText(chartOf(), mine, { policies, now: NOW }), /Rules changed/);
  assert.doesNotMatch(orgGuideText(chartOf(), mine, { policies: [policies[1]], now: NOW, ruleNews: true }), /Rules changed/);
});

// On a preview, 2026-12-26: over MCP `orient` has no session flags, so no `treeEntriesUnder`, and a check-in stayed silent
// about a policy just edited. Sabotage: drop the `objectLists` branch from `policyReader` (`orient/areaOrg.js`) → fails.
test("a check-in names a changed policy where no flag narrows the listing, asking for the policy folders alone", async () => {
  const store = seatedWorld(Date.now() - 60_000);
  const asked = [];
  store.treeChildren = async () => null;
  store.treeManifest = async ({ folder }) => {
    asked.push(folder);
    const paths = ["organization/policies/team/merge.md", "organization/policies/secret/pay.md"].filter((path) => path.startsWith(`${folder}/`));
    return { served: true, entries: paths.map((path) => ({ path, updatedAt: Date.now() })), cursor: null };
  };
  assert.equal(store.treeEntriesUnder, undefined);
  const rules = [...RULES, { prefix: "organization/policies/secret", vis: "private" }];
  const out = said(await toolOrient(store, "team", rules, new PrivacyOverrides(), { for: "Kite", check: true }));
  assert.match(out, /Rules changed since your last check-in: `organization\/policies\/team\/merge\.md`\./);
  assert.doesNotMatch(out, /secret/);
  assert.deepEqual(asked.sort(), ["organization/policies", "policies"]);
});

// Through the tool, so the wiring is held too. Sabotage: drop `policies` from `botCheckAnswer`'s call, or `ruleNews` from `orgAboutAnswer`.
test("a policy this connection can't see is never named", async () => {
  const store = seatedWorld(Date.now() - 60_000);
  const whole = store.treeEntries;
  const fresh = [{ key: "organization/policies/team/merge.md", uploaded: new Date() }, { key: "organization/policies/secret/pay.md", uploaded: new Date() }];
  store.treeEntriesUnder = async (folders) => [...(await whole()).filter(({ key }) => folders.some((folder) => key.startsWith(`${folder}/`))), ...fresh];
  const rules = [...RULES, { prefix: "organization/policies/secret", vis: "private" }];
  for (const args of [{ about: "org" }, { for: "Kite", check: true }]) {
    const out = said(await toolOrient(store, "team", rules, new PrivacyOverrides(), args));
    assert.match(out, /Rules changed[\s\S]*organization\/policies\/team\/merge\.md/, JSON.stringify(args));
    assert.doesNotMatch(out, /secret/);
  }
  // A bot runner's bot reads `about: "org"` first on every run, so its check-in asks for no listing of its own.
  let listed = 0;
  const under = store.treeEntriesUnder;
  store.treeEntriesUnder = async (folders) => (folders.includes("organization/policies") && (listed += 1), await under(folders));
  store.actor = { ...store.actor, clientId: "context_bot_runner_kite" };
  assert.doesNotMatch(said(await toolOrient(store, "team", rules, new PrivacyOverrides(), { for: "Kite", check: true })), /Rules changed/);
  assert.equal(listed, 0);
});
