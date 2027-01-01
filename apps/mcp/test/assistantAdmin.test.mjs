// An Executive assistant's `admin` power: the person's owner steps over MCP, never for its own position
// (`src/approvals/assistantAdmin.js`; Dev2, 2026-12-16). Invented people and bots only.
import test from "node:test";
import assert from "node:assert/strict";
import { authorityAction } from "../src/approvals/authorityAction.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { POWERS, ACTING_POWERS } from "../src/seats/assistantPowers.js";
import { memoryAccess } from "../src/organization/positionMemory.js";
import { adminAssistantFor, adminAssistantOf, assistantChartProblems } from "../src/approvals/assistantAdmin.js";
import { assistantMaySwitch } from "../src/botRunner/appRoute.js";
import { authorityNoteFolders, authorityPositionNotes } from "./authorityPositionNotes.mjs";
import { withOrganization, withoutOrganization } from "./helpers/organizationParts.mjs";

const session = {
  workspaceId: "w",
  workspaceKind: "shared",
  workspaceSlug: "team",
  actorUserId: "alice",
  actorClientId: "claude",
  grantId: "g",
  role: "owner",
  scope: "team",
  scopes: ["context:read", "context:write"],
};
const positions = [
  { id: "chief", parent: null, actor: "alice", kind: "human", areas: ["product"] },
  { id: "aide", parent: "chief", actor: "pip", kind: "bot", areas: [] },
  { id: "helper", parent: "chief", actor: "rex", kind: "bot", areas: [] },
  { id: "other", parent: null, actor: "bea", kind: "human", areas: [] },
  { id: "bea-aide", parent: "other", actor: "zed", kind: "bot", areas: [] },
];
const link = (from, to, powers, grantedBy = to, more = {}) => ({
  from, to, areas: [], actions: [], exclusions: [], expiresAt: null, powers, grantedBy, ...more,
});
const adminLink = link("aide", "chief", ["admin", "mail", "routine"]);
const base = { positions, links: [adminLink], authorizedHumans: { product: ["chief"] }, rules: [] };
const env = { CONTEXT_AUTHORITY_PREVIEW: "on", CONTEXT_ORG_CORE: "on" };

function world(initial = positions) {
  let current = null;
  const state = { bots: [] };
  const client = {
    mail: { bound: async () => ({ served: true, bots: state.bots.map((bot) => ({ bot, name: bot })) }) },
    readDecision: async () => (current ? { ok: true, decision: current } : { ok: false, reason: "missing" }),
    createDecision: async ({ record }) => ({ ok: true, decision: (current = { record, version: 1 }) }),
    replaceDecision: async ({ record, expectedVersion }) =>
      current?.version === expectedVersion ? { ok: true, decision: (current = { record, version: expectedVersion + 1 }) } : { ok: false },
  };
  const notes = authorityPositionNotes(initial);
  const store = withPrivacyAuthority({
    actor: { workspaceId: "w", userId: "alice", grantId: "g", clientId: "claude", role: "owner" },
    env,
    objectReading: { home: "object", scope: "team", workspaceId: "w", userId: "alice", client },
    list: notes.list,
    treeManifest: notes.treeManifest,
    head: async (key) => notes.get(key),
    get: async (key) => notes.get(key),
  }, { rules: { etag: "acl", accessVersion: 1, folders: authorityNoteFolders, notes: [] } });
  const run = (args, changes = {}) => authorityAction({ session: { ...session, ...changes }, store, args });
  return { run, state, notes, store, current: () => current };
}
const publish = (chart, expectedVersion) => ({ action: "configure", chart, expectedVersion });

test("admin is a power to grant, but never an acting power in the person's position", () => {
  assert.ok(POWERS.includes("admin"));
  assert.ok(!ACTING_POWERS.includes("admin"));
  // An admin-only assistant does not write the person's position memory.
  const seats = positions.map((p) => ({ ...p }));
  const memo = memoryAccess({ seats, links: [link("aide", "chief", ["admin"])], folder: "chief", mode: "write", part: "lessons", bots: ["pip"], now: 1 });
  assert.equal(memo.ok, false);
});

test("the assistant holding admin publishes the person's own links, recorded as acting for them", async () => {
  const w = world();
  // Nothing published yet: an assistant has nothing to act under, so only the person's own connection bootstraps.
  w.state.bots = ["pip"];
  await assert.rejects(w.run(publish(base, 0)));
  w.state.bots = [];
  assert.equal((await w.run(publish(base, 0))).version, 1);
  assert.equal(w.current().record.publishedBy.account, "alice");
  assert.equal(w.current().record.publishedBy.assistant, undefined);

  w.state.bots = ["pip"];
  const grant = { ...base, links: [adminLink, link("helper", "chief", ["mail"], "chief", { expiresAt: 9e15 })] };
  // `mail` has one home: the person's new grant must not double it, so give helper routine instead.
  const routine = { ...base, links: [adminLink, link("helper", "chief", ["routine"])] };
  await assert.rejects(w.run(publish(grant, 1)), /Assistant powers refused/);
  assert.equal((await w.run(publish(routine, 1))).version, 2);
  assert.deepEqual(
    { ...w.current().record.publishedBy, at: 0 },
    { account: "alice", assistant: "pip", position: "aide", for: "chief", power: "admin", at: 0 },
  );
  // Taking a link to the person off is theirs to ask for too.
  assert.equal((await w.run(publish(base, 2))).version, 3);
});

test("an assistant never grants to itself, beyond its own powers, or outside its person", async () => {
  const w = world();
  assert.equal((await w.run(publish(base, 0))).version, 1);
  w.state.bots = ["pip"];
  const tries = [
    // Its own position wider.
    [{ ...base, links: [link("aide", "chief", ["admin", "mail", "routine", "personal"])] }, /may not grant to a position its own bots hold/],
    // A power it does not hold.
    [{ ...base, links: [adminLink, link("helper", "chief", ["personal"])] }, /only powers it holds/],
    // Another person's links.
    [{ ...base, links: [adminLink, link("bea-aide", "other", ["mail"])] }, /only to its person's own positions/],
    // Who approves an area.
    [{ ...base, authorizedHumans: {} }, /who approves each area/],
  ];
  for (const [chart, why] of tries) await assert.rejects(w.run(publish(chart, 1)), why);
  // Another bot this same connection is counts as itself.
  w.state.bots = ["pip", "rex"];
  await assert.rejects(w.run(publish({ ...base, links: [adminLink, link("helper", "chief", ["mail"], "chief")] }, 1)));
  // A connection of somebody else's account (an editor) is not the person's assistant.
  w.state.bots = ["pip"];
  await assert.rejects(w.run(publish(base, 1), { role: "editor" }));
  assert.equal(w.current().version, 1);
});

test("a seat change is the note edit itself: never stale, and a publish carries the grants alone", async () => {
  const w = world();
  const entrusted = { ...base, links: [adminLink, link("helper", "chief", ["routine"])] };
  assert.equal((await w.run(publish(entrusted, 0))).version, 1);
  // A bot's edit of the position notes reseats a bot position and adds a hire: the chart shows it on the next read,
  // with nothing to republish (Dev, 2026-12-20: the notes are the org chart).
  w.state.bots = ["pip"];
  const hired = { id: "newhire", parent: "chief", actor: "jhon", kind: "human", areas: [] };
  const reseated = [...positions.map((p) => (p.id === "helper" ? { ...p, actor: "lin" } : p)), hired];
  w.notes.setPositions(reseated);
  const read = await w.run({ action: "chart" });
  assert.equal(read.authorityStale, false);
  assert.equal(read.version, 1);
  assert.equal(read.chart.positions.find((s) => s.id === "helper").actor, "lin");
  assert.equal(read.chart.positions.find((s) => s.id === "newhire").parent, "chief");
  // The admin assistant still publishes the person's grants, and the stored row never holds seats.
  assert.equal((await w.run(publish(entrusted, 1))).version, 2);
  assert.equal(w.current().record.mailSeats, undefined);
  assert.deepEqual(
    { ...w.current().record.publishedBy, at: 0 },
    { account: "alice", assistant: "pip", position: "aide", for: "chief", power: "admin", at: 0 },
  );
});

test("the grants stay refused to every caller that is not the person or their admin assistant", async () => {
  const w = world();
  const entrusted = { ...base, links: [adminLink, link("helper", "chief", ["routine"])] };
  assert.equal((await w.run(publish(entrusted, 0))).version, 1);
  // A bot with no admin link to the person (rex holds helper, but has no link at all).
  w.state.bots = ["rex"];
  await assert.rejects(w.run(publish(entrusted, 1)));
  // Another person's assistant, on its own account's connection.
  w.state.bots = ["zed"];
  await assert.rejects(w.run(publish(entrusted, 1)));
  // The admin assistant, but on an editor's connection.
  w.state.bots = ["pip"];
  await assert.rejects(w.run(publish(entrusted, 1), { role: "editor" }));
  // A stale expected version.
  await assert.rejects(w.run(publish(entrusted, 0)));
  // Its admin link expired since it was published.
  const expiring = { ...base, links: [link("aide", "chief", ["admin", "mail", "routine"], "chief", { expiresAt: Date.now() + 50 }), link("helper", "chief", ["routine"])] };
  const v = world();
  assert.equal((await v.run(publish(expiring, 0))).version, 1);
  v.state.bots = ["pip"];
  await new Promise((resolve) => setTimeout(resolve, 80));
  await assert.rejects(v.run(publish(expiring, 1)));
  assert.equal(w.current().version, 1);
  assert.equal(v.current().version, 1);
  // The person's own connection publishes it.
  w.state.bots = [];
  assert.equal((await w.run(publish(entrusted, 1))).version, 2);
});

test("assistantChartProblems holds rules and policy pins fixed", () => {
  const acting = { assistant: positions[1], person: positions[0], link: adminLink };
  const previous = { links: [adminLink], rules: [{ project: "p", step: "s", area: "product", decision: "d", policyRevision: "1" }], authorizedHumans: {}, mailSeats: positions };
  const next = { links: [adminLink], rules: [{ project: "p", step: "s", area: "product", decision: "d", policyRevision: "2" }], authorizedHumans: {} };
  assert.match(assistantChartProblems({ previous, next, positions, acting, userId: "alice", bots: ["pip"] }).join(" "), /re-pin/);
  assert.deepEqual(assistantChartProblems({ previous, next: { ...next, rules: previous.rules }, positions, acting, userId: "alice", bots: ["pip"] }), []);
});

test("adminAssistantFor needs a live admin link to the connection's own person", () => {
  assert.equal(adminAssistantFor({ positions, links: [adminLink], userId: "alice", bots: ["pip"], now: 1 }).assistant.id, "aide");
  assert.equal(adminAssistantFor({ positions, links: [adminLink], userId: "bea", bots: ["pip"], now: 1 }), null);
  assert.equal(adminAssistantFor({ positions, links: [link("aide", "chief", ["mail"])], userId: "alice", bots: ["pip"], now: 1 }), null);
  assert.equal(adminAssistantFor({ positions, links: [link("aide", "chief", ["admin"], "chief", { expiresAt: 1 })], userId: "alice", bots: ["pip"], now: 2 }), null);
  assert.equal(adminAssistantFor({ positions, links: [adminLink], userId: "alice", bots: ["rex"], now: 1 }), null);
});

test("an admin assistant may test and switch the person's other bots, never itself or a sign-in", async () => {
  const w = world();
  assert.equal((await w.run(publish(base, 0))).version, 1);
  w.state.bots = ["pip"];
  const card = { mine: true };
  for (const op of ["logins-status", "logins-approve", "logins-withdraw", "restart", "wake"]) {
    assert.equal(await assistantMaySwitch({ op, bot: "workhorse" }, w.store, session, card), true);
    assert.equal(await assistantMaySwitch({ op, bot: "pip" }, w.store, session, card), false);
  }
  assert.equal(await assistantMaySwitch({ op: "test", bot: "workhorse", harness: "claude-code", model: "x" }, w.store, session, card), true);
  assert.equal(await assistantMaySwitch({ op: "switch", bot: "workhorse", testId: "t", revision: "r" }, w.store, session, card), true);
  assert.equal(await assistantMaySwitch({ op: "switch", bot: "pip", testId: "t", revision: "r" }, w.store, session, card), false);
  assert.equal(await assistantMaySwitch({ op: "login-start", bot: "workhorse", harness: "codex" }, w.store, session, card), false);
  assert.equal(await assistantMaySwitch({ op: "disconnect", bot: "workhorse", harness: "codex", revision: "r" }, w.store, session, card), false);
  assert.equal(await assistantMaySwitch({ op: "test", bot: "workhorse", harness: "claude-code", model: "x" }, w.store, session, { mine: false }), false);
  assert.equal(await assistantMaySwitch({ op: "test", bot: "workhorse", harness: "claude-code", model: "x" }, w.store, { ...session, role: "editor" }, card), false);
  // A managed run's own grant is its bot, never its person's assistant.
  const runner = { ...session, actorClientId: "context_bot_runner_pip" };
  assert.equal(await adminAssistantOf(Object.assign(Object.create(w.store), { actor: { ...w.store.actor, clientId: runner.actorClientId } }), runner), null);
  // Without the admin link nothing passes.
  w.state.bots = [];
  assert.equal((await w.run(publish({ ...base, links: [] }, 1))).version, 2);
  w.state.bots = ["pip"];
  assert.equal(await assistantMaySwitch({ op: "test", bot: "workhorse", harness: "claude-code", model: "x" }, w.store, session, card), false);
});

test("with no Organization, or a chart that can't be read, a bot has none of its person's owner steps, whatever a card's delegate line says", async () => {
  const w = world();
  assert.equal((await w.run(publish(base, 0))).version, 1);
  w.state.bots = ["pip"];
  const restart = () => assistantMaySwitch({ op: "restart", bot: "workhorse" }, w.store, session, { mine: true });
  // The person's own card naming the bot gives it their mail. It is read for nothing here.
  const get = w.store.get;
  w.store.get = async (key) => (String(key).endsWith("people/alice.md") ? { etag: "1", text: async () => "---\nkind: person\ndelegate: pip\n---\n" } : await get(key));
  assert.equal(await restart(), true);
  await withoutOrganization(async () => {
    assert.equal(await restart(), false);
    assert.equal(await adminAssistantOf(w.store, session), null);
    await assert.rejects(w.run(publish(base, 1)));
  });
  await withOrganization({ organizationFiles: async () => { throw new Error("the workspace did not answer"); } }, async () => assert.equal(await restart(), false));
  await withOrganization({ organizationFiles: async () => ({ positions, issues: ["A position note can't be read."], canCreate: false }) }, async () => assert.equal(await restart(), false));
  assert.equal(await restart(), true);
});
