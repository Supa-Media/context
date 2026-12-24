// Mail to a role (`src/tools/notes/mailRoleTo.js`, `toolSendMail` in `mail.js`; agent mail v2 change 8): a line to
// `role:product` reaches whoever holds the product area now, in any mail note and in a bot's own mail folder, and a
// role held by a person with no delegate bot is refused with the fix. Fake names only (Tally, Quill, @ana, @ben).
//
// Sabotage: make the role branch read only the bare word (`const role = bare !== null && !bareIsName ? bare : null` in
// `mail.js`, so an explicit `role:` falls to a name) → the `role:` cases fail: "an explicit role:ops is a role even where
// a line joined as ops is" among them.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }, { prefix: "projects", vis: "team" }];
const card = (holder, handle) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "@ana"\nreach: webhook\n---\n\n# ${holder}\n`;
// Areas take no mail (2026-12-16): a role is reached from any mail note, here a project's.
const PRODUCT_MAIL = "projects/launch/mail/ben.md";
const BOT_MAIL = "bots/tally/mail/ben.md";
const FINANCE_MAIL = "projects/books/mail/ben.md";

/**
 * Product is held by Tally, a bot @ana owns; devops-lead by @ana's delegate Quill; finance by @ben, a person with no
 * delegate. The connection sends as @ana.
 */
async function world(extra = {}) {
  const base = createMemoryStore();
  await base.put("areas/about.md","---\nmail_aliases: [product=product, devops-lead=devops, ops=operations, finance=operations/Finance]\n---\n");
  await base.put("bots/tally/about.md", card("Tally", "tally"));
  await base.put("bots/quill/about.md", card("Quill", "quill"));
  await base.put("areas/product/about.md", "---\nowner: Tally\n---\n\n# Product\n");
  await base.put("areas/devops/about.md", "---\nowner: \"@ana\"\ndelegate: Quill\n---\n\n# Devops\n");
  await base.put("areas/operations/Finance/about.md", "---\nowner: \"@ben\"\n---\n\n# Finance\n");
  await base.put(PRODUCT_MAIL, "# Mail with Product\n");
  await base.put(BOT_MAIL, "# Mail with Tally\n");
  await base.put(FINANCE_MAIL, "# Mail with Finance\n");
  for (const [key, value] of Object.entries(extra)) await base.put(key, value);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "editor" };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, base, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const lastMail = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail").at(-1);
const send = (store, path, to, extra = {}) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { text: "Can you take this?", to, kind: "ask", used: 1, ...extra } });

test("role:product reaches the product area's holder, in an area's mail note", async () => {
  const { store, text } = await world();
  const sent = await send(store, PRODUCT_MAIL, "role:product");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "tally", "the line is to Tally's mail name, not the role's words");
  assert.match(said(sent), /mail role product: held by Tally now, so this went to tally/);
});

test("role:product reaches the holder in a bot's own mail folder too", async () => {
  const { store, text } = await world();
  const sent = await send(store, BOT_MAIL, "role:Product ");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, BOT_MAIL)).to, "tally");
});

test("when the holder of an area changes, the next line to its role goes to the new holder", async () => {
  const { store, base, text } = await world();
  await base.put("areas/product/about.md", "---\nowner: Quill\n---\n\n# Product\n");
  const sent = await send(store, PRODUCT_MAIL, "role:product");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "quill");
  assert.match(said(sent), /held by Quill now/);
});

test("a role held by a person with no delegate bot is refused, and the refusal says how to name them", async () => {
  const { store, text } = await world();
  const refused = await send(store, FINANCE_MAIL, "role:finance");
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /role finance is held by @ben, who has no executive assistant or other bot acting for them; name them with to/);
  assert.doesNotMatch(await text(FINANCE_MAIL), /Can you take this/);
});

test("a devops-lead area held by a person with a delegate bot reaches that delegate", async () => {
  const { store, text } = await world({ "projects/ops/mail/ben.md": "# Mail with Devops\n" });
  const sent = await send(store, "projects/ops/mail/ben.md", "role:devops-lead");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, "projects/ops/mail/ben.md")).to, "quill");
});

test("a bare role word goes to the role only when no joined name or bot answers to it", async () => {
  const { store, text } = await world();
  const sent = await send(store, PRODUCT_MAIL, "product", { kind: "note", used: 1 });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "tally", "a bare role word is the role");
});

test("a bare word that is a name joined to the note is a name, never a role", async () => {
  // A line from "product" joined this note as that name: "product" is the joined name, so it is not the role.
  const joined = mail.appendMail("# Mail with Product\n", { at: "2026-12-05T10:00:00.000Z", from: "product", app: "Quill", kind: "joined" });
  let body = "# Mail with Product\n";
  for (const change of joined.changes) body = body.slice(0, change.from) + change.insert + body.slice(change.to);
  const { store, text } = await world({ [PRODUCT_MAIL]: body });
  const sent = await send(store, PRODUCT_MAIL, "product", { kind: "note", used: 1 });
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "product", "the joined name keeps its line");
  assert.doesNotMatch(said(sent), /mail role/);
});

test("a role nobody holds because its area is missing says so, with the fix", async () => {
  const { store } = await world();
  const refused = await send(store, PRODUCT_MAIL, "role:ops");
  assert.equal(refused.isError, true, said(refused));
  assert.match(said(refused), /role ops has no area here/);
});

test("role mail lands in an owner-folder bot's own mail note, `bots/<owner>/<bot>/mail/`", async () => {
  const OWNER_BOT_MAIL = "bots/ana/tally/mail/ben.md";
  const { store, text } = await world({ [OWNER_BOT_MAIL]: "# Mail with Tally\n" });
  const sent = await send(store, OWNER_BOT_MAIL, "role:product");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, OWNER_BOT_MAIL)).to, "tally");
});

test("an explicit role:ops is a role even where a line joined as ops is in the note; a bare ops is that name", async () => {
  const joined = mail.appendMail("# Mail with Product\n", { at: "2026-12-05T10:00:00.000Z", from: "ops", app: "Quill", kind: "joined" });
  let body = "# Mail with Product\n";
  for (const change of joined.changes) body = body.slice(0, change.from) + change.insert + body.slice(change.to);
  const { store, text } = await world({ [PRODUCT_MAIL]: body, "areas/operations/about.md": "---\nowner: Quill\n---\n\n# Operations\n" });
  const explicit = await send(store, PRODUCT_MAIL, "role:ops");
  assert.equal(explicit.isError, undefined, said(explicit));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "quill", "the role's holder, not the joined name");
  const bare = await send(store, PRODUCT_MAIL, "ops", { kind: "note" });
  assert.equal(bare.isError, undefined, said(bare));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "ops", "a bare word that is a joined name stays a name");
});

test("role:cto follows a change in the published holder, independent of area owners", async () => {
  const { store, text } = await world();
  for (const actor of ["tally", "quill"]) {
    store.mailPositionChart = async () => ({ version: 4, authorityStale: false, deliverySeat:{id:"cto"}, chart: { positions: [{id:"cto",kind:"bot",actor}] } });
    const result = await send(store, PRODUCT_MAIL, "role:cto");
    assert.equal(result.isError, undefined, said(result));
    assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:cto");
  }
});

test("CTO mail fails closed on an unavailable, stale or missing holder", async () => {
  const { store, text } = await world();
  const original = await text(PRODUCT_MAIL);
  const seat = {id:"cto",kind:"bot",actor:"tally"};
  // A stale chart fails closed unless the seat itself was verified against its published pin (`deliverySeat`).
  for (const [positions,authorityStale,deliverySeat] of [[[],false,{id:"cto"}],[[seat],true,null],[[{...seat,actor:"missing"}],false,{id:"cto"}],[[seat,seat],false,{id:"cto"}],[[seat],false,{id:"other"}],[[seat],false,null]]) {
    store.mailPositionChart = async () => ({version:3,authorityStale,deliverySeat,chart:{positions}});
    assert.equal((await send(store,PRODUCT_MAIL,"role:cto")).isError,true);
  }
  for (const [version, issues] of [[0, []], [3, ["Position notes use duplicate IDs."]]]) {
    store.mailPositionChart = async () => ({version,issues,authorityStale:false,deliverySeat:{id:"cto"},chart:{positions:[seat]}});
    assert.equal((await send(store,PRODUCT_MAIL,"role:cto")).isError,true);
  }
  delete store.mailPositionChart;
  assert.equal((await send(store,PRODUCT_MAIL,"role:cto")).isError,true);
  assert.equal(await text(PRODUCT_MAIL),original);
});

// Dev2's role:pos-12 (2026-12-16): a chart stale for this reader (a private area note it can't see, or an area moved
// since the last publish) still delivers to a seat that is exactly as published; before, every position was refused.
test("a seat verified against its published pin is reached even when the rest of the chart is stale", async () => {
  const { store, text } = await world();
  store.mailPositionChart = async () => ({ version: 8, authorityStale: true, issues: [], deliverySeat: { id: "pos-12" },
    chart: { positions: [{ id: "pos-12", aliases: ["growth-assistant"], kind: "bot", actor: "tally" }] } });
  const sent = await send(store, PRODUCT_MAIL, "role:pos-12");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:pos-12");
});

// Dev2's role:pos-12 again (2026-12-16, logged reason "card"): a tool call's store has no treeEntries, so the seat's
// card was looked for only in the sender's own bots folder; Billy's is another person's (bots/<them>/billy).
test("a seat held by another person's bot is found by its card wherever it is", async () => {
  const { store, text } = await world({ "bots/bea/pip/about.md": "---\nholder: Pip\nkind: agent\nbot: grok\nmail_name: pip\nbelongs_to: \"@bea\"\n---\n\n# Pip\n" });
  delete store.treeEntries;
  store.mailPositionChart = async () => ({ version: 11, authorityStale: false, issues: [], deliverySeat: { id: "pos-12" },
    chart: { positions: [{ id: "pos-12", aliases: ["growth-assistant"], kind: "bot", actor: "pip" }] } });
  const sent = await send(store, PRODUCT_MAIL, "role:pos-12");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:pos-12");
});

test("new positions work without a code change and exact position IDs precede area aliases", async () => {
  for (const id of ["brand-new-seat", "product"]) {
    const { store, text } = await world();
    store.mailPositionChart = async () => ({ version: 7, authorityStale: false, deliverySeat:{id}, chart: { positions: [{id,kind:"bot",actor:"quill"}] } });
    const sent = await send(store, PRODUCT_MAIL, "role:" + id);
    assert.equal(sent.isError, undefined, said(sent));
    assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:"+id);
  }
});

test("an unverified chart match cannot fall through to the wrong area", async () => {
  const {store} = await world();
  store.mailPositionChart = async () => ({version:1,authorityStale:true,chart:{positions:[{id:"product",kind:"bot",actor:"quill"}]}});
  assert.equal((await send(store,PRODUCT_MAIL,"role:product")).isError,true);
  store.mailPositionChart = async () => ({version:1,authorityStale:false,chart:{positions:[]}});
  assert.equal((await send(store,PRODUCT_MAIL,"role:product")).isError,undefined);
  assert.equal((await send(store,PRODUCT_MAIL,"role:unknown-seat")).isError,true);
});

test("role:cto and role:pos-17 reach one holder, and the line keeps the permanent ID", async () => {
  for (const asked of ["role:cto", "role:pos-17"]) {
    const { store, text } = await world();
    store.mailPositionChart = async () => ({ version: 5, authorityStale: false, deliverySeat: { id: "pos-17" },
      chart: { positions: [{ id: "pos-17", aliases: ["cto"], kind: "bot", actor: "quill" }] } });
    const sent = await send(store, PRODUCT_MAIL, asked);
    assert.equal(sent.isError, undefined, said(sent));
    assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:pos-17");
  }
});

test("an alias two positions claim fails closed", async () => {
  const { store } = await world();
  const seat = (id) => ({ id, aliases: ["cto"], kind: "bot", actor: "quill" });
  store.mailPositionChart = async () => ({ version: 5, authorityStale: false, deliverySeat: { id: "pos-17" },
    chart: { positions: [seat("pos-17"), seat("pos-18")] } });
  assert.equal((await send(store, PRODUCT_MAIL, "role:cto")).isError, true);
});

// Linus's role:cto and role:pos-3 (2026-12-22): "pos-3 is no role here". A reader whose chart read came back empty (no
// chart, or a chart without the seat the live notes name) fell through to the legacy area aliases, which cannot know a
// `pos-N`, and was told the position does not exist. It is refused for its real reason, and an empty read is retried once.
test("a position ID the chart read could not show is refused for that reason, never as no role", async () => {
  const { store, text } = await world();
  const original = await text(PRODUCT_MAIL);
  for (const view of [
    { version: 14, authorityStale: false, issues: [], chart: null },
    { version: 14, authorityStale: false, issues: [], chart: { positions: [] } },
    { version: 14, authorityStale: false, issues: [], deliverySeat: { id: "pos-3" }, chart: { positions: [{ id: "pos-9", kind: "bot", actor: "tally" }] } },
  ]) {
    store.mailPositionChart = async () => view;
    for (const asked of ["role:pos-3", "role:cto"]) {
      const sent = await send(store, PRODUCT_MAIL, asked);
      if (asked === "role:cto" && !view.deliverySeat) continue;
      assert.equal(sent.isError, true);
      assert.doesNotMatch(said(sent), /no role here/, asked);
    }
  }
  assert.equal(await text(PRODUCT_MAIL), original);
});

test("an empty chart read for a position ID is read again once before it is refused", async () => {
  const { store, text } = await world();
  let reads = 0;
  store.mailPositionChart = async () => ++reads === 1
    ? { version: 14, authorityStale: false, issues: [], chart: null }
    : { version: 14, authorityStale: false, issues: [], deliverySeat: { id: "pos-3" }, chart: { positions: [{ id: "pos-3", aliases: ["cto"], kind: "bot", actor: "tally" }] } };
  const sent = await send(store, PRODUCT_MAIL, "role:pos-3");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal(reads, 2);
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:pos-3");
});

test("a position Tex holds takes mail as its person's does, and one with nobody above it is refused aloud", async () => {
  const { store, text } = await world();
  const seat = { id: "pos-9", kind: "bot", actor: "tex", parent: "pos-1", title: "Assistant", path: "organization/positions/assistant.md" };
  const lead = { id: "pos-1", kind: "human", actor: "acct-ana", handle: "@ana", parent: null, title: "Lead", path: "organization/positions/lead.md" };
  store.mailPositionChart = async () => ({ version: 2, authorityStale: false, issues: [], deliverySeat: { id: "pos-9" }, chart: { positions: [seat, lead] } });
  const sent = await send(store, PRODUCT_MAIL, "role:pos-9");
  assert.equal(sent.isError, undefined, said(sent));
  assert.equal((await lastMail(text, PRODUCT_MAIL)).to, "role:pos-9");
  store.mailPositionChart = async () => ({ version: 2, authorityStale: false, issues: [], deliverySeat: { id: "pos-9" }, chart: { positions: [seat] } });
  assert.equal((await send(store, PRODUCT_MAIL, "role:pos-9")).isError, true);
});
