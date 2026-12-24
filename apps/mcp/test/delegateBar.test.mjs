// The bots page's delegate bar (SUPA-194, placement A): `POST /files/seat` (`src/live/seatRoute.js`) reads and sets the
// reader's own seat through `personSeat.js`, and the app's own save (`/files/write`) is held by the same guard as an
// agent's. Fake names only (Rex, Quill, Tally, @ana, @ben).
//
// ## Sabotage record
//
// - Answering `on: true` without `seatsOn` fails "with the seat off for the reader, the bar is not drawn".
// - Dropping the owner filter in `seatState` fails "lists only the reader's own bots".
// - Reading the cards from the route's own store, not `listed` → "lists only the reader's own bots" fails: the app's
//   store lists no tree, so the menu was empty for everybody while this file's store listed one of its own.
// - Dropping `texSeated` from `seatState` fails "Tex in the position under the reader's".
// - Dropping `seatChangeRefusal` from the app's save (`live/noteWriteRoute.js`) fails noteWriteRoute.test.mjs "the app's save
//   is held by the delegate seat's guard".
import assert from "node:assert/strict";
import { test } from "node:test";

import { handleSeat, seatAskOf } from "../src/live/seatRoute.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { noteProperties } from "../src/lists/properties.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const card = (holder, handle, owner) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "${owner}"\nreach: webhook\n---\n\n# ${holder}\n`;

async function world({ seat = true, as = "@ana" } = {}) {
  const base = createMemoryStore();
  await base.put("bots/ana/rex/about.md", card("Rex", "rex", "@ana"));
  await base.put("bots/ana/quill/about.md", card("Quill", "quill", "@ana"));
  await base.put("bots/ben/tally/about.md", card("Tally", "tally", "@ben"));
  await base.put("areas/people/ana.md", "---\nkind: person\nholder: \"@ana\"\ndelegate: Quill\n---\n\n# Ana\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Context app", clientName: "Context app", grantId: "grant-1", name: as, role: "editor" };
  Object.defineProperty(store, "env", { value: seat ? { CONTEXT_DELEGATE_SEAT: seat === true ? "on" : seat } : {}, configurable: true });
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  const props = async (key) => noteProperties((await (await base.get(key))?.text()) ?? "");
  return { store, base, props };
}

const SESSION = { workspaceId: "ws-test", scope: "team", scopes: ["context:read", "context:write"], grantedGroups: [] };
const ask = (store, body, session = SESSION) =>
  handleSeat(new Request("https://gateway.test/files/seat", { method: "POST", body: body === undefined ? "" : JSON.stringify(body) }), store, session);

test("the bar reads the reader's seat, missed-asks bot and own bots", async () => {
  const { store } = await world();
  const response = await ask(store);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.on, true);
  assert.equal(body.seat, "Quill");
  assert.equal(body.dead_letter, "");
  assert.deepEqual(body.bots.map((bot) => bot.name), ["Quill", "Rex"], "lists only the reader's own bots");
});

test("Tex in the position under the reader's is their delegate on the bar, whatever bot the card names", async () => {
  const { store } = await world();
  store.env.CONTEXT_ORG_CORE = "on";
  const positions = [
    { id: "pos-1", kind: "human", actor: "acct-ana", handle: "@ana", parent: null, title: "Lead", path: "organization/positions/lead/about.md" },
    { id: "pos-2", kind: "bot", actor: "tex", parent: "pos-1", title: "Executive assistant", path: "organization/positions/ea/about.md" },
  ];
  store.mailPositionChart = async () => ({ version: 1, authorityStale: false, issues: [], chart: { positions, links: [] } });
  assert.equal((await (await ask(store)).json()).seat, "Tex");
  const refused = await ask(store, { seat: "Rex" });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).message, /Tex holds Executive assistant/);
});

test("with the seat off for the reader, the bar is not drawn and a set is refused", async () => {
  const { store, props } = await world({ seat: "@ben" });
  const read = await (await ask(store)).json();
  assert.deepEqual(read, { kind: "seat", on: false });
  const set = await ask(store, { seat: "Rex" });
  assert.equal(set.status, 409);
  assert.equal((await props("areas/people/ana.md")).delegate, "Quill", "nothing written");
});

test("the bar sets both, and null takes one away", async () => {
  const { store, props } = await world();
  const set = await (await ask(store, { seat: "Rex", dead_letter: "Quill" })).json();
  assert.equal(set.seat, "Rex");
  assert.equal(set.dead_letter, "Quill");
  assert.equal((await props("areas/people/ana.md")).delegate, "Rex");
  const cleared = await (await ask(store, { dead_letter: null })).json();
  assert.equal(cleared.dead_letter, "");
});

test("the bar refuses another person's bot, and a person, with the tool's words", async () => {
  const { store, props } = await world();
  for (const seat of ["Tally", "@ben"]) {
    const refused = await ask(store, { seat });
    assert.equal(refused.status, 409, seat);
    assert.match((await refused.json()).message, /refused/);
  }
  assert.equal((await props("areas/people/ana.md")).delegate, "Quill");
});

test("a set needs the write scope; a read needs read", async () => {
  const { store } = await world();
  assert.equal((await ask(store, { seat: "Rex" }, { ...SESSION, scopes: ["context:read"] })).status, 403);
  assert.equal((await ask(store, undefined, { ...SESSION, scopes: [] })).status, 403);
});

test("the ask takes only seat and dead_letter, each one line", async () => {
  const of = (body) => seatAskOf(new Request("https://gateway.test/", { method: "POST", body }));
  assert.deepEqual(await of(""), {});
  assert.deepEqual(await of(JSON.stringify({ seat: "Rex" })), { seat: "Rex" });
  assert.equal(await of(JSON.stringify({ seat: "Rex", area: "areas/x" })), null);
  assert.equal(await of(JSON.stringify({ seat: "Rex\nowner: @ben" })), null);
  assert.equal(await of(JSON.stringify({ seat: 3 })), null);
  assert.equal(await of("[1]"), null);
});
