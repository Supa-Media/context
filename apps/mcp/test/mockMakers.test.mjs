// A comment on a mock reaches who made it (projects/mock-comments-in-mail, option A): the gateway records the maker
// from the save's signer, never from a caller's field, and the maker is told after the note's owner, through the same
// can-read, mute and unsubscribe filters. Fake values only.
//
// Sabotage: drop the `maker` line in `commentRecipients.js` → "a pin on an inline mock reaches its maker" and "a pin on
// an attached artifact" fail; skip `sees` for the maker → "a maker who can't open the note" fails; make `remap` keep
// makers by number → "a mock added above another" fails; take the maker from an argument in `mockMaker.js` →
// "the signer, never an argument" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import mockPins from "../../../packages/shared/src/mockPins.cjs";
import { commentTagWatch } from "../src/workspaceStore/commentTags.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { commentInbox } from "../src/workspaceStore/commentInbox.js";
import { mockMakers } from "../src/workspaceStore/mockMakers.js";
import { fenceChanges, recordMockMaker, saveSigner } from "../src/tools/notes/mockMaker.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-07T15:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const CARDS = new Map([
  ["urkel", { slug: "urkel", path: "bots/nora/urkel/about.md", props: { holder: "Urkel", bot: "urkel" } }],
  ["steve-jobs", { slug: "steve-jobs", path: "bots/nora/steve-jobs/about.md", props: { holder: "Steve Jobs", bot: "steve-jobs" } }],
]);
const MOCK = "# Redesign\n\n```html-preview\n<p>mock</p>\n```\n";

/** A note store, its watch, its makers and items; `opens` says which people may open the notes. */
function world({ opens = ["@nora", "@kim"], owner = "steve-jobs" } = {}) {
  const notes = new Map();
  const { sql } = durableSqlite();
  const pings = commentPings(sql, { now: () => NOW });
  const makers = mockMakers(sql, { now: () => NOW });
  const rows = {
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path, noteId: id } : null),
    byPath: (path) => [...notes].map(([noteId, note]) => ({ noteId, path: note.path })).find((row) => row.path === path) ?? null,
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const told = [];
  const watch = commentTagWatch(sql, {
    rows,
    objects,
    bots: () => ({ cardOfMail: (mail) => CARDS.get(mail) ?? null }),
    pings,
    makers,
    reach: { sees: (who) => opens.includes(who), owner: () => owner, delegateOf: () => null },
    tell: (message) => told.push(message),
    defer: () => {},
    now: () => NOW,
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  const inbox = (who) => commentInbox({ rows, objects }, pings, [who], () => true, { now: NOW }).items;
  return { save, inbox, makers, pings, told };
}

const pin = (text, { embed = "inline:1", author = "@nora", body = "Drag to rank?", html = "<p>mock</p>" } = {}) =>
  comments.applyChanges(text, mockPins.addPin(text, { embed, x: 0.25, y: 0.5, hash: mockPins.mockHash(html), author, body, at: iso(NOW - 60_000) }).changes);

test("a pin on an inline mock reaches its maker after the note's owner, and shows for its writer", { skip }, () => {
  const { save, inbox, makers, told } = world();
  makers.remap("n1", [{ from: null }], "urkel");
  save("n1", "projects/redesign/research.md", pin(MOCK));
  // The owner (Steve Jobs) and the maker (Urkel) each hold one item; no mention, so no webhook.
  assert.deepEqual(inbox("steve-jobs").map(({ reason, text }) => ({ reason, text })), [{ reason: "owner", text: "Drag to rank?" }]);
  assert.deepEqual(inbox("urkel").map(({ reason, text, unread, quote }) => ({ reason, text, unread, quote })), [{ reason: "owner", text: "Drag to rank?", unread: true, quote: "inline:1" }]);
  assert.equal(told.length, 0);
  // The writer sees their own pin arrived, already answered.
  assert.deepEqual(inbox("@nora").map(({ text, unread }) => ({ text, unread })), [{ text: "Drag to rank?", unread: false }]);
});

test("a pin on an attached .html artifact reaches the maker of that file", { skip }, () => {
  const { save, inbox, makers } = world({ owner: null });
  save("f1", "projects/redesign/board.html", "<h1>Board</h1>");
  makers.file("f1", "urkel");
  const note = "# Redesign\n\n![[board.html]]\n";
  save("n1", "projects/redesign/research.md", pin(note, { embed: "board.html", html: "<h1>Board</h1>", body: "Filters?" }));
  assert.deepEqual(inbox("urkel").map(({ reason, text, quote }) => ({ reason, text, quote })), [{ reason: "owner", text: "Filters?", quote: "board.html" }]);
});

test("a mock with no maker recorded falls back to the note's owner alone", { skip }, () => {
  const { save, inbox } = world();
  save("n1", "projects/redesign/research.md", pin(MOCK));
  assert.equal(inbox("steve-jobs").length, 1);
  assert.equal(inbox("urkel").length, 0);
});

test("a maker who can't open the note is never told, and a muted or unsubscribed maker hears only a mention", { skip }, () => {
  const lost = world({ opens: ["@nora"] });
  lost.makers.remap("n1", [{ from: null }], "@kim");
  lost.save("n1", "projects/redesign/research.md", pin(MOCK));
  assert.deepEqual(lost.inbox("@kim"), [], "@kim made the mock but may not open the note now");

  const quiet = world({ owner: null });
  quiet.makers.remap("n1", [{ from: null }], "urkel");
  quiet.pings.follow("urkel", "n1", { mode: "unsubscribe" });
  quiet.save("n1", "projects/redesign/research.md", pin(MOCK));
  assert.deepEqual(quiet.inbox("urkel"), [], "unsubscribed from the note");
});

test("a new pinned thread that tags someone still reaches the maker, as it reaches the owner", { skip }, () => {
  const { save, inbox, makers } = world({ owner: null });
  makers.remap("n1", [{ from: null }], "urkel");
  const first = pin(MOCK, { body: "@steve-jobs is this right?" });
  save("n1", "projects/redesign/research.md", first);
  // A new thread reaches the maker even when it tags someone, as it reaches the owner.
  assert.equal(inbox("urkel").length, 1);
  assert.equal(inbox("steve-jobs")[0].reason, "mention");
});

test("a mock added above another does not take its maker; a removed one drops its own", { skip }, () => {
  const { makers } = world();
  makers.remap("n1", [{ from: null }], "urkel");
  const one = MOCK;
  const two = "# Redesign\n\n```html-preview\n<p>new</p>\n```\n\n```html-preview\n<p>mock</p>\n```\n";
  makers.remap("n1", fenceChanges(one, two), "steve-jobs");
  assert.equal(makers.of("n1", "inline:1"), "steve-jobs");
  assert.equal(makers.of("n1", "inline:2"), "urkel");
  makers.remap("n1", fenceChanges(two, one), "@nora");
  assert.equal(makers.of("n1", "inline:1"), "urkel");
  assert.equal(makers.of("n1", "inline:2"), null);
  assert.equal(fenceChanges(one, one.replace("mock", "edited")), null, "an edited mock keeps its number and maker");
  assert.equal(makers.remap("n1", [{ from: null }], "bad: name"), true);
  assert.equal(makers.of("n1", "inline:1"), null, "a name that is no signer is never kept");
});

test("the maker is the save's signer, never an argument", async () => {
  const sent = [];
  const objectComments = { maker: async (path, fields) => sent.push({ path, ...fields }) };
  // A person's own connection, bound as no bot.
  const person = { actor: { name: "@Nora" }, objectComments };
  await recordMockMaker(person, { path: "projects/a.md", before: "# A\n", after: MOCK, created: false, as: "urkel" });
  assert.deepEqual(sent.at(-1), { path: "projects/a.md", author: "@nora", fences: [{ from: null }] }, "`as` names no bot this connection is bound as, so it is the person");
  // A bot's helper signs as its bot.
  await recordMockMaker({ actor: { name: "@nora", helper: { mail: "urkel" } }, objectComments }, { path: "projects/b.html", before: null, after: "<p>x</p>", created: true });
  assert.deepEqual(sent.at(-1), { path: "projects/b.html", author: "urkel" });
  // Nothing added or removed: no call.
  const before = sent.length;
  await recordMockMaker(person, { path: "projects/a.md", before: MOCK, after: MOCK.replace("mock", "v2"), created: false });
  assert.equal(sent.length, before);
  // Tex and a connection with no person record nobody.
  assert.equal(await saveSigner({ actor: { client: "Tex", name: "@nora" } }, "projects/a.md"), null);
  assert.equal(await saveSigner({ actor: { name: "Cursor" } }, "projects/a.md"), null);
});

test("the workspace object keeps a maker only for a note the caller may open", { skip }, async () => {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-mock-makers" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: () => {},
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const store = object.ready();
  store.rows.pinWorkspace("ws_fake");
  store.rows.put(["projects", "private"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] }, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const call = async (op, body) =>
    await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(body) }))).json();
  const id = (n) => `0199a000-0000-7000-8000-00000000000${n}`;
  await call("ws.create", { workspaceId: "ws_fake", path: "projects/plan.md", noteId: id(1), key: `notes/${id(1)}.md`, text: MOCK, tier: "team", at: 5 });
  await call("ws.create", { workspaceId: "ws_fake", path: "private/mine.md", noteId: id(2), key: `notes/${id(2)}.md`, text: MOCK, tier: "private", at: 6 });
  const team = { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member" };
  const kept = await call("ws.comments.maker", { ...team, path: "projects/plan.md", author: "urkel", fences: [{ from: null }] });
  assert.deepEqual(kept, { served: true, found: true, ok: true });
  assert.equal(store.mockMakers.of(id(1), "inline:1"), "urkel");
  const hidden = await call("ws.comments.maker", { ...team, path: "private/mine.md", author: "urkel", fences: [{ from: null }] });
  assert.equal(hidden.found, false);
  assert.equal(store.mockMakers.of(id(2), "inline:1"), null);
  // Without fences it is a `.html` note's maker, and a Markdown note is not one.
  const notFile = await call("ws.comments.maker", { ...team, path: "projects/plan.md", author: "urkel" });
  assert.equal(notFile.ok, false);
  // A `.html` note is kept at `files/<noteId>.html`, so its id is read from its row (missed on the first preview run).
  store.rows.put([{ id: "file-html", path: "projects/board.html", kind: "file", noteId: id(3), storageKey: `files/${id(3)}.html`, at: 7 }]);
  const html = await call("ws.comments.maker", { ...team, path: "projects/board.html", author: "urkel" });
  assert.deepEqual(html, { served: true, found: true, ok: true });
  assert.equal(store.mockMakers.of(id(3), "file"), "urkel");
});
