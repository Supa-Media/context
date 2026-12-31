// Tex is told it is its person's Executive assistant (`src/orient/texSeat.js`): in the roster its turns read, and in
// `orient { about: "org" }`, which used to answer that nobody held a position.
//
// The store here has no org chart (`mailPositionChart`), as Tex's own calls about a shared workspace have none: a first
// version read the chart, passed its tests on a stand-in chart, and said nothing on a real preview.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `texSeatLine` returning "" → "says so first" and "about org" fail.
//  2. `sees(path)` dropped from the paths read → "a note it can't open" fails.
//  3. `speakersOf(store)` replaced by ["@ana"] → "only its own person" fails.
//  4. The position read only when `texSeated` is true → "whoever the delegate setting names" fails.
//  5. `groupChat` dropped → "a group chat" fails.
//  6. `seat.parent` matched at any depth → "a position further down" fails.
import { chooseAreas } from "./helpers/areasOn.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolOrient } from "../src/orient/tool.js";
import { parsePrivacyManifest } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const PATH = "organization/positions/ea/about.md";
const rules = (hidden = false) =>
  parsePrivacyManifest(
    "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\n" +
      `default_visibility: private\n\nfolder_defaults:\n  areas: team\n  bots: team\n  organization: ${hidden ? "private" : "team"}\n\nnote_overrides:\n  # none\n` +
      "```\n\n<!-- END BRAIN PRIVACY RULES -->\n",
  );

async function world({ as = "@ana", holder = "tex", seats = "on", card = "", parent = "lead", actor = {} } = {}) {
  const base = createMemoryStore();
  await chooseAreas(base);
  await base.put("areas/shop/about.md", '---\nowner: "@ana"\n---\n\n# Shop\n');
  await base.put("areas/people/ana.md", `---\nkind: person\nholder: "@ana"\n${card}---\n\n# Ana\n`);
  await base.put("organization/positions/lead/about.md", '---\nid: lead\npos: pos-1\ntitle: Lead\nkind: human\nholder: "@ana"\nactor: acct-ana\n---\n\n# Lead\n');
  await base.put("organization/positions/buyer/about.md", "---\nid: buyer\npos: pos-3\ntitle: Buyer\nkind: bot\nactor: rex\nreports_to: lead\n---\n\n# Buyer\n");
  await base.put(PATH, `---\nid: ea\npos: pos-2\ntitle: Executive assistant\nkind: bot\nactor: ${holder}\nreports_to: ${parent}\n---\n\n# Executive assistant\n`);
  const store = withServedTree(base);
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Tex", grantId: "grant-1", name: as, role: "editor", ...actor };
  Object.defineProperty(store, "env", { value: { CONTEXT_DELEGATE_SEAT: seats, CONTEXT_ORG_CORE: "on" }, configurable: true });
  store.treeEntries = async () => ["areas/shop/about.md", "areas/people/ana.md"].map((key) => ({ key, uploaded: new Date(0) }));
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  return store;
}

const orient = async (store, about, hidden) => {
  const { rules: folders, overrides } = rules(hidden);
  return (await toolOrient(store, "team", folders, overrides, { about })).content.map((part) => part.text).join("\n");
};

test("the roster says so first, with the position and its note", async () => {
  const out = await orient(await world(), "roster");
  assert.match(out, /^Tex is @ana's executive assistant in this workspace, in the position Executive assistant \(pos-2\): `organization\/positions\/ea\/about\.md`\./);
  assert.match(out, /Who holds each area:/, "the rest is as it was");
});

test("about org names it too, not that nobody holds a position", async () => {
  const out = await orient(await world(), "org");
  assert.match(out, /^Tex is @ana's executive assistant/);
  assert.doesNotMatch(out, /No position note seats/);
});

test("a note it can't open is not named, nor that Tex holds it", async () => {
  assert.doesNotMatch(await orient(await world(), "org", true), /Tex is|positions\/|pos-2/);
});

test("a position further down is not the assistant's", async () => {
  assert.doesNotMatch(await orient(await world({ parent: "buyer" }), "roster"), /Tex is/);
});

test("a group chat is told nothing", async () => {
  assert.doesNotMatch(await orient(await world({ actor: { groupChat: true } }), "roster"), /Tex is/);
});

test("only its own person hears it, and only while Tex holds the position", async () => {
  for (const options of [{ as: "@ben" }, { holder: "rex" }]) {
    assert.doesNotMatch(await orient(await world(options), "roster"), /Tex is/);
    assert.match(await orient(await world(options), "org"), /No position note seats/);
  }
});

test("the position counts whoever the delegate setting names, as it does for their asks", async () => {
  assert.match(await orient(await world({ seats: "@someone" }), "org"), /^Tex is @ana's executive assistant in this workspace, in the position/);
  assert.match(await orient(await world({ seats: "" }), "roster"), /^Tex is @ana's executive assistant in this workspace, in the position/);
});

test("a card that says delegate: Tex counts with no position, while the setting covers its person", async () => {
  const card = { holder: "rex", card: "delegate: Tex\n" };
  assert.match(await orient(await world(card), "org"), /^Tex is @ana's executive assistant in this workspace\./);
  assert.doesNotMatch(await orient(await world({ ...card, seats: "@someone" }), "org"), /Tex is/);
});
