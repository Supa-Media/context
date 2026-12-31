// Retiring delegate lines at cutover (SUPA-228 Step 0, `src/organization/assistantSeat.js`). Invented people and bots.
import { chooseAreas } from "./helpers/areasOn.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { cutOverSeat, mailAssistants } from "../src/organization/assistantSeat.js";
import { cutOverOf } from "../src/workspaceStore/cutOver.js";
import { registerOrgSource } from "../src/workspaceStore/orgChart.js";
import { botDirectory } from "../src/workspaceStore/botDirectory.js";
import { botOfArea } from "../src/workspaceStore/botMail.js";
import { toolSetArea } from "../src/tools/notes/setArea.js";
import { cutOverSeatOf } from "../src/tools/notes/personSeat.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const seat = (id, actor, kind = "human", parent = null) => ({ id, actor, kind, parent, areas: [] });
const positions = [
  seat("lead", "u-ana"),
  seat("held", "u-ben", "human", "lead"),
  seat("aide", "quill", "bot", "lead"),
  seat("ben-aide", "tally", "bot", "held"),
];
const grant = (from, to, grantedBy = to) => ({ from, to, areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail"], grantedBy });
const links = [grant("aide", "lead"), grant("ben-aide", "held")];
const owners = { quill: "@ana", rex: "@ana", tally: "@ben" };

test("a person is cut over only by an assistant of their own holding their mail power", () => {
  assert.deepEqual(mailAssistants({ positions, links }, { now: 0 }).sort(), ["quill", "tally"]);
  assert.deepEqual(mailAssistants({ positions, links }, { hold: ["held"], now: 0 }), ["quill"]);
  const candidates = mailAssistants({ positions, links }, { now: 0 });
  assert.equal(cutOverSeat(candidates, "@ana", (m) => owners[m]), "quill");
  assert.equal(cutOverSeat(candidates, "ana", (m) => owners[m]), "quill");
  assert.equal(cutOverSeat(candidates, "@ben", (m) => owners[m]), "tally");
  // Someone else's bot never becomes your seat, and two of yours fail back to today's line.
  assert.equal(cutOverSeat(candidates, "@cy", (m) => owners[m]), null);
  assert.equal(cutOverSeat(["quill", "rex"], "@ana", (m) => owners[m]), null);
  assert.deepEqual(mailAssistants({ positions, links: [] }, { now: 0 }), []);
});

// ---- The workspace object: area mail.
const CARDS = {
  "bots/ana/rex/about.md": { holder: "Rex", kind: "agent", bot: "rex", belongs_to: "@ana" },
  "bots/ana/quill/about.md": { holder: "Quill", kind: "agent", bot: "quill", belongs_to: "@ana" },
  "bots/ben/tally/about.md": { holder: "Tally", kind: "agent", bot: "tally", belongs_to: "@ben" },
  "areas/people/ana.md": { kind: "person", holder: "@ana", delegate: "Rex" },
};
function objectSide(routing, record = { links }) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (q, ...a) => { const rows = db.prepare(q).all(...a); return { toArray: () => rows }; } };
  // The seats are the position notes (`orgChart.js`); the chart row keeps the owner's grants.
  registerOrgSource(sql, { seats: () => positions.map((p) => ({ ...p, path: `organization/positions/${p.id}.md` })) });
  sql.exec("CREATE TABLE ws_decisions (id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL)");
  if (record) sql.exec("INSERT INTO ws_decisions VALUES ('chart', 1, ?)", JSON.stringify(record));
  const rows = { filesUnder: (prefix) => Object.keys(CARDS).filter((p) => p.startsWith(prefix)).map((path) => ({ path })) };
  const facts = { props: ({ paths }) => ({ props: paths.filter((p) => CARDS[p]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: CARDS[path] }) })) }) };
  return botDirectory({ rows, facts, areasRoot: () => "areas", seats: () => "on", cutOver: (handle, dir) => cutOverOf(sql, routing, handle, dir, 0) });
}
const area = (properties) => JSON.stringify({ properties });

test("in the object, the chart's assistant replaces the person card's and the area's delegate lines", () => {
  const bots = objectSide({ hold: [] });
  assert.equal(bots.seatOf("@ana"), "quill");
  assert.equal(botOfArea(area({ owner: "@ana", delegate: "Rex" }), bots), "quill");
  // Held, off, or no chart: today's lines stand.
  assert.equal(objectSide({ hold: ["lead"] }).seatOf("@ana"), "rex");
  assert.equal(objectSide(false).seatOf("@ana"), "rex");
  assert.equal(objectSide({ hold: [] }, null).seatOf("@ana"), "rex");
});

// ---- The gateway: role mail and the retired writes.
const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
const card = (holder, handle, owner) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "${owner}"\nreach: webhook\n---\n\n# ${holder}\n`;
async function world({ orgCore = "on", chart = { positions, links }, stale = false } = {}) {
  const base = createMemoryStore();
  await chooseAreas(base);
  await base.put("bots/ana/rex/about.md", card("Rex", "rex", "@ana"));
  await base.put("bots/ana/quill/about.md", card("Quill", "quill", "@ana"));
  await base.put("bots/ben/tally/about.md", card("Tally", "tally", "@ben"));
  await base.put("areas/people/ana.md", "---\nkind: person\nholder: \"@ana\"\ndelegate: Rex\n---\n\n# Ana\n");
  await base.put("areas/devops/about.md", "---\nowner: \"@ana\"\ndelegate: Rex\n---\n\n# Devops\n");
  await base.put("projects/devops/mail/ben.md", "# Mail with Devops\n");
  await base.put("areas/about.md", "---\nmail_aliases: [devops-lead=devops]\n---\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceSlug: "team", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "editor" };
  Object.defineProperty(store, "env", { value: { CONTEXT_DELEGATE_SEAT: "on", ...(orgCore ? { CONTEXT_ORG_CORE: orgCore } : {}) }, configurable: true });
  store.mailPositionChart = async () => ({ version: 2, authorityStale: stale, chart });
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, text };
}
const said = (result) => result.content.map((part) => part.text).join("\n");
async function roleMail(options) {
  const { store, text } = await world(options);
  const sent = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "projects/devops/mail/ben.md", mail: { text: "Can you take this?", to: "role:devops-lead", kind: "ask", used: 1 } });
  assert.equal(sent.isError, undefined, said(sent));
  return mail.parseMail((await text("projects/devops/mail/ben.md")) ?? "").events.filter((e) => e.kind === "mail").at(-1).to;
}

test("role mail to an area a cut-over person owns reaches their assistant, not the delegate line", async () => {
  assert.equal(await roleMail(), "quill");
  // Off, stale, or no assistant of theirs: the person card's seat, as before.
  assert.equal(await roleMail({ orgCore: false }), "rex");
  // A stale chart cuts nobody over (role mail itself is refused then, by the chart check before it).
  assert.equal(await cutOverSeatOf((await world({ stale: true })).store, "@ana"), null);
  assert.equal(await roleMail({ chart: { positions, links: [grant("ben-aide", "held")] } }), "rex");
});

test("after cutover, new seat and area delegate lines are refused; null still takes an old line away", async () => {
  const { store } = await world();
  const manage = (args) => toolSetArea(store, "team", RULES, new PrivacyOverrides(), args);
  assert.match(said(await manage({ seat: "Rex" })), /retired for @ana: Quill/);
  assert.match(said(await manage({ area: "areas/devops", delegate: "Rex" })), /retired|seat/);
  assert.equal((await manage({ area: "areas/devops", delegate: null })).isError, undefined);
  assert.equal((await manage({ seat: null })).isError, undefined);
});
