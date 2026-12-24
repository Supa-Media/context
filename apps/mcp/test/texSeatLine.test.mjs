// Tex is told it is its person's Executive assistant (`src/orient/texSeat.js`): in the roster its turns read, and in
// `orient { about: "org" }`, which used to answer that nobody held a position.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `texSeatLine` returning "" → "says so first" and "about org" fail.
//  2. `canSee` dropped → "a note it can't open" fails.
//  3. `speakerOf(store)` replaced by "@ana" → "only its own person" fails.
//  4. The position read only when `texSeated` is true → "whoever the delegate setting names" fails.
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

async function world({ as = "@ana", holder = "tex", seats = "on", card = "" } = {}) {
  const base = createMemoryStore();
  await base.put("areas/shop/about.md", '---\nowner: "@ana"\n---\n\n# Shop\n');
  await base.put("areas/people/ana.md", `---\nkind: person\nholder: "@ana"\n${card}---\n\n# Ana\n`);
  const store = withServedTree(base);
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Tex", grantId: "grant-1", name: as, role: "editor" };
  Object.defineProperty(store, "env", { value: { CONTEXT_DELEGATE_SEAT: seats, CONTEXT_ORG_CORE: "on" }, configurable: true });
  store.treeEntries = async () => ["areas/shop/about.md", "areas/people/ana.md"].map((key) => ({ key, uploaded: new Date(0) }));
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  const positions = [
    { id: "pos-1", kind: "human", actor: "acct-ana", handle: "@ana", parent: null, title: "Lead", path: "organization/positions/lead/about.md" },
    { id: "pos-2", kind: "bot", actor: holder, parent: "pos-1", title: "Executive assistant", path: PATH },
  ];
  store.mailPositionChart = async () => ({ version: 1, authorityStale: false, issues: [], chart: { positions, links: [] } });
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

test("a note it can't open is not named", async () => {
  const out = await orient(await world(), "org", true);
  assert.match(out, /^Tex is @ana's executive assistant in this workspace\./);
  assert.doesNotMatch(out, /positions|pos-2/);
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
