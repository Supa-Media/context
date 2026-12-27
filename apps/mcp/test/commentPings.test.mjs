// Every comment reaches someone (projects/doc-collaboration, part 1): who a new comment is for, one item per person
// and thread, unread until answered, a delegate first, and nothing twice. Fake values only.
//
// Sabotage: drop the `to.has(who)` dedupe in `commentRecipients.js` → "one item for owner, mentioned and subscribed"
// fails; drop the `seen` bookkeeping in `commentTags.js` → "saving the note unchanged" fails; drop `sees(who) !== true`
// → "a person who can't open the note" fails; drop `answered_at = NULL` from `ping` → "a mention comes through a mute" fails;
// drop the delegate branch → "a delegate first" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import mockPins from "../../../packages/shared/src/mockPins.cjs";
import { commentTagWatch, moveBotCommentItems } from "../src/workspaceStore/commentTags.js";
import { commentPings, DELEGATE_OVERDUE_MS } from "../src/workspaceStore/commentPings.js";
import { commentInbox } from "../src/workspaceStore/commentInbox.js";
import { delegateOf, personSees } from "../src/workspaceStore/commentReach.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-03T15:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function apply(text, outcome) {
  assert.equal(outcome.error, undefined, outcome.error);
  return comments.applyChanges(text, outcome.changes);
}
const start = (text, { author, body, at, quote = "launch" }) => {
  const outcome = comments.addThread(text, { quote, author, body, at });
  return { text: apply(text, outcome), id: outcome.id };
};
const reply = (text, { thread, author, body, at }) => apply(text, comments.appendEvent(text, { thread, kind: "comment", author, body, at }));
const resolve = (text, { thread, author, at }) => apply(text, comments.appendEvent(text, { thread, kind: "resolved", author, at }));

const CARDS = new Map([
  ["grok-bot", { slug: "grok-bot", path: "bots/nora/grok-bot/about.md", props: { holder: "Grok Bot", bot: "grok" } }],
  ["billy", { slug: "billy", path: "bots/wren/billy/about.md", props: { holder: "Billy", bot: "billy" } }],
]);

/** A note store, a watch and its items; `opens` says which people may open the note, `delegates` their delegate bot. */
function world({ opens = ["@ada", "@kim", "@lee", "@nora"], owner = "@ada", delegates = {} } = {}) {
  const notes = new Map();
  const told = [];
  let clock = NOW;
  const { sql } = durableSqlite();
  const pings = commentPings(sql, { now: () => clock });
  const rows = {
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path, storageKey: `notes/${id}.md` } : null),
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const watch = commentTagWatch(sql, {
    rows,
    objects,
    bots: () => ({ cardOfMail: (mail) => CARDS.get(mail) ?? null }),
    pings,
    reach: { sees: (who) => opens.includes(who), owner: () => owner, delegateOf: (who) => delegates[who] ?? null },
    tell: (message) => told.push(message),
    defer: () => {},
    now: () => clock,
  });
  const save = (id, text, path = "projects/plan.md") => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  const inbox = (who, filter = "all") => commentInbox({ rows, objects }, pings, [who], () => true, { filter, now: clock });
  return { told, save, pings, inbox, sql, notes, tick: (ms) => (clock += ms), now: () => clock };
}

const BODY = "# Plan\n\nThe launch is Monday.\n";

test("one item for someone who is owner, mentioned and subscribed at once", { skip }, () => {
  const { save, pings, inbox } = world({ owner: "@ada" });
  pings.follow("@ada", "n1", { mode: "subscribe" });
  const first = start(BODY, { author: "@kim", body: "@ada is Monday right?", at: iso(NOW - 60_000) });
  save("n1", first.text);
  const items = inbox("@ada").items;
  assert.equal(items.length, 1);
  assert.equal(items[0].reason, "mention");
  assert.equal(items[0].quote, "launch");
  assert.equal(items[0].text, "@ada is Monday right?");
  assert.equal(items[0].from, "@kim");
  assert.equal(items[0].noteId, "n1");
  assert.equal(items[0].unread, true);
  // The author is never told of their own comment: it is listed for them, already answered, so they can see it arrived.
  const own = inbox("@kim");
  assert.deepEqual(own.items.map(({ text, from, unread, reason }) => ({ text, from, unread, reason })), [{ text: "@ada is Monday right?", from: "@kim", unread: false, reason: "following" }]);
  assert.equal(own.counts.unread, 0);
  assert.equal(inbox("@kim", "unread").items.length, 0);
});

// A comment's author line is note text, written by whoever may save the note. `own` is the one path that MAKES an item
// rather than updating one, so it is the one that must ask whether that person may open the note: an item they never
// see still counts against the 200 an item list keeps per person (`MAX_PINGS_PER_WHO`).
test("a comment signed with the name of someone who cannot open the note gives them no item", { skip }, () => {
  const { save, pings } = world({ opens: ["@kim"], owner: "@kim" });
  const planted = start(BODY, { author: "@lee", body: "not mine", at: iso(NOW - 60_000) });
  save("n1", planted.text);
  assert.deepEqual(pings.itemsOf("@lee"), [], "@lee may not open this note, so nothing of it is kept for them");
  // The writer who may open it still has their own comment listed, as #289 intended (@kim is this note's owner too,
  // so their items also hold the owner's one for the planted comment's note).
  const mine = start(BODY, { author: "@kim", body: "mine", at: iso(NOW - 30_000) });
  save("n2", mine.text, "projects/other.md");
  const own = pings.itemsOf("@kim").filter((item) => item.noteId === "n2");
  assert.deepEqual(own.map(({ reason, answeredAt }) => ({ reason, answered: answeredAt !== null })), [{ reason: "following", answered: true }]);
});

// Nora pinned two comments on a mock in a note whose front matter says `owner: Steve Jobs` (2026-12-05): no @mention,
// so the owning bot was the only one who should hear, and nobody did, and Nora's own Comments tab showed nothing.
test("a pin on a mock reaches the bot the note's owner line names, and shows for its writer", { skip }, async () => {
  const { noteOwner } = await import("../src/workspaceStore/commentReach.js");
  const botOf = (tag) => (CARDS.has(tag) ? tag : null);
  const shared = { members: { getMeta: () => ({ kind: "shared", slug: "acme" }) } };
  assert.equal(noteOwner(shared, { owner: "Grok Bot" }, botOf), "grok-bot");
  assert.equal(noteOwner(shared, { owner: "Nobody Here" }, botOf), null, "a name no card signs tells nobody");
  assert.equal(noteOwner(shared, { owner: "@Ada" }, botOf), "@ada");
  // Without a bot directory, as before.
  assert.equal(noteOwner(shared, { owner: "Grok Bot" }), null);
  // A project with several owners tells each of them (Seyi, 2026-12-07: "comments go to the project owners inbox").
  const { noteOwners } = await import("../src/workspaceStore/commentReach.js");
  assert.deepEqual(noteOwners(shared, { owner: ["@Ada", "Grok Bot", "Nobody Here"] }, botOf), ["@ada", "grok-bot"]);
  assert.deepEqual(noteOwners(shared, { owner: "Grok Bot" }, botOf), ["grok-bot"], "one line is one owner");
  assert.deepEqual(noteOwners(shared, {}, botOf), [], "a shared note with no owner line tells no owner");

  const { save, inbox, told } = world({ owner: "grok-bot" });
  const mock = "# Redesign\n\n```html-preview\n<p>mock</p>\n```\n";
  const outcome = mockPins.addPin(mock, { embed: "inline:1", x: 0.25, y: 0.5, hash: mockPins.mockHash("<p>mock</p>"), author: "@nora", body: "No way to drag the ranks?", at: iso(NOW - 60_000) });
  assert.equal(outcome.error, undefined, outcome.error);
  save("n1", comments.applyChanges(mock, outcome.changes));
  const bot = inbox("grok-bot");
  assert.deepEqual(bot.items.map(({ reason, text, from, unread, quote }) => ({ reason, text, from, unread, quote })), [{ reason: "owner", text: "No way to drag the ranks?", from: "@nora", unread: true, quote: "inline:1" }]);
  // No mention, so no webhook call: the owner hears it in its check-in.
  assert.equal(told.length, 0);
  const mine = inbox("@nora");
  assert.equal(mine.items.length, 1);
  assert.equal(mine.items[0].unread, false);
  assert.equal(mine.items[0].text, "No way to drag the ranks?");
});

test("writing in a thread never answers a newer comment waiting there for the writer", { skip }, () => {
  const { pings } = world();
  pings.ping({ who: "@ada", noteId: "n1", thread: "abcd", commentKey: "abcd|@kim|late", from: "@kim", at: NOW - 1_000, reason: "mention" });
  // Ada's own older comment syncs in after Kim's newer one.
  pings.own({ who: "@ada", noteId: "n1", thread: "abcd", commentKey: "abcd|@ada|early", from: "@ada", at: NOW - 60_000 });
  const [item] = pings.itemsOf("@ada");
  assert.equal(item.answeredAt, null);
  assert.equal(item.commentKey, "abcd|@kim|late");
  assert.equal(item.reason, "mention");
});

test("saving the whole note unchanged, or edited elsewhere, tells nobody again", { skip }, () => {
  const { save, inbox, told } = world();
  const first = start(BODY, { author: "@kim", body: "@ada and @grok-bot, look", at: iso(NOW - 60_000) });
  save("n1", first.text);
  const before = { ada: JSON.stringify(inbox("@ada")), bot: JSON.stringify(inbox("grok-bot")), told: told.length };
  save("n1", first.text);
  save("n1", first.text.replace("Monday", "Tuesday"));
  assert.equal(JSON.stringify(inbox("@ada")), before.ada);
  assert.equal(JSON.stringify(inbox("grok-bot")), before.bot);
  assert.equal(told.length, before.told);
});

test("a note first seen with old comments tells nobody", { skip }, () => {
  const { save, inbox } = world();
  save("n1", start(BODY, { author: "@kim", body: "@ada old ask", at: iso(NOW - 2 * 60 * 60 * 1000) }).text);
  assert.equal(inbox("@ada").items.length, 0);
});

test("a person who can't open the note is not queued", { skip }, () => {
  const { save, inbox } = world({ opens: ["@ada", "@kim"] });
  save("n1", start(BODY, { author: "@kim", body: "@lee and @ada see this", at: iso(NOW - 60_000) }).text);
  assert.equal(inbox("@lee").items.length, 0);
  assert.equal(inbox("@ada").items.length, 1);
});

test("an item stays unread until answered, not until listed; a reply answers its writer, a resolve everyone", { skip }, () => {
  const { save, inbox } = world({ owner: null });
  let { text, id } = start(BODY, { author: "@kim", body: "@ada @lee thoughts?", at: iso(NOW - 60_000) });
  save("n1", text);
  inbox("@ada");
  inbox("@ada");
  assert.equal(inbox("@ada").items[0].unread, true, "listing never reads it");
  text = reply(text, { thread: id, author: "@ada", body: "yes", at: iso(NOW - 50_000) });
  save("n1", text);
  assert.equal(inbox("@ada").items[0].unread, false, "answered by its holder's reply");
  assert.equal(inbox("@lee").items[0].unread, true, "a reply told @lee again, still unread");
  assert.equal(inbox("@kim").items[0].unread, true, "@kim follows the thread they started");
  text = resolve(text, { thread: id, author: "@kim", at: iso(NOW - 40_000) });
  save("n1", text);
  assert.equal(inbox("@lee").items[0].unread, false, "resolved answers everyone's");
  assert.equal(inbox("@kim").items[0].unread, false);
});

test("replies in one thread are one item per person, updated", { skip }, () => {
  const { save, inbox } = world({ owner: null });
  let { text, id } = start(BODY, { author: "@kim", body: "@ada first", at: iso(NOW - 60_000) });
  save("n1", text);
  text = reply(text, { thread: id, author: "@kim", body: "second", at: iso(NOW - 50_000) });
  save("n1", text);
  text = reply(text, { thread: id, author: "@lee", body: "third", at: iso(NOW - 40_000) });
  save("n1", text);
  const items = inbox("@ada").items;
  assert.equal(items.length, 1);
  assert.equal(items[0].text, "third");
  assert.equal(items[0].from, "@lee");
  assert.equal(items[0].reason, "mention", "a later reply keeps a mention a mention");
  // A comment elsewhere in the note follows only its own thread.
  ({ text } = start(text, { author: "@lee", body: "another point", at: iso(NOW - 30_000), quote: "Monday" }));
  save("n1", text);
  assert.equal(inbox("@ada").items.length, 1);
});

test("a mention added by editing a comment tells only the person added, once", { skip }, () => {
  const { save, inbox } = world({ owner: null });
  const { text } = start(BODY, { author: "@kim", body: "@ada look", at: iso(NOW - 60_000) });
  save("n1", text);
  const edited = text.replace("@ada look", "@ada look, and @lee");
  save("n1", edited);
  save("n1", edited);
  assert.equal(inbox("@lee").items.length, 1);
  assert.equal(inbox("@ada").items.length, 1);
});

test("Subscribe tells of every new thread; Mute keeps a thread quiet; Unsubscribe the note, but never a mention", { skip }, () => {
  const { save, inbox, pings } = world({ owner: null });
  pings.follow("@lee", "n1", { mode: "subscribe" });
  let { text, id } = start(BODY, { author: "@kim", body: "first", at: iso(NOW - 60_000) });
  save("n1", text);
  assert.equal(inbox("@lee").items[0].reason, "subscribed");
  pings.follow("@lee", "n1", { thread: id, mode: "mute" });
  assert.equal(inbox("@lee").items[0].unread, false, "muting answers it");
  text = reply(text, { thread: id, author: "@kim", body: "more", at: iso(NOW - 50_000) });
  save("n1", text);
  assert.equal(inbox("@lee").items[0].unread, false, "a muted thread stays quiet");
  text = reply(text, { thread: id, author: "@kim", body: "@lee you specifically", at: iso(NOW - 40_000) });
  save("n1", text);
  assert.equal(inbox("@lee").items[0].unread, true, "a mention comes through a mute");
  pings.follow("@lee", "n1", { mode: "unsubscribe" });
  ({ text } = start(text, { author: "@kim", body: "new thread", at: iso(NOW - 30_000), quote: "Monday" }));
  save("n1", text);
  assert.equal(inbox("@lee").items.filter((item) => item.unread).length, 1, "an unsubscribed note's new thread tells nobody");
});

test("a person with a delegate is reached through it first, marked routed, and overdue at 4 hours", { skip }, () => {
  const { save, inbox, told, tick } = world({ owner: null, delegates: { "@nora": "grok-bot" } });
  save("n1", start(BODY, { author: "@kim", body: "@nora can you approve?", at: iso(NOW - 60_000) }).text);
  assert.equal(inbox("@nora").items.length, 0, "never past the delegate");
  const [item] = inbox("grok-bot").items;
  assert.equal(item.via, "@nora");
  assert.equal(item.overdue, false);
  assert.deepEqual(told.map((each) => each.bot), ["grok-bot"]);
  tick(DELEGATE_OVERDUE_MS);
  const later = inbox("grok-bot");
  assert.equal(later.items[0].overdue, true);
  assert.equal(later.counts.overdue, 1);
});

test("a delegate is not told for someone who can't open the note", { skip }, () => {
  const { save, inbox } = world({ owner: null, opens: ["@kim"], delegates: { "@nora": "grok-bot" } });
  save("n1", start(BODY, { author: "@kim", body: "@nora look", at: iso(NOW - 60_000) }).text);
  assert.equal(inbox("grok-bot").items.length, 0);
});

test("an item holds the note id: a rename still lists it, at its new path; edited-away words are marked", { skip }, () => {
  const { save, inbox, notes } = world({ owner: null });
  const { text } = start(BODY, { author: "@kim", body: "@ada look", at: iso(NOW - 60_000) });
  save("n1", text);
  notes.set("n1", { path: "projects/renamed.md", text: text.replace("launch", "release") });
  const [item] = inbox("@ada").items;
  assert.equal(item.path, "projects/renamed.md");
  assert.equal(item.textChanged, true);
  assert.equal(item.quote, "launch");
});

test("context#183's bot comment items move into comment items once, never listed twice", { skip }, () => {
  const { sql, pings, inbox, notes } = world();
  sql.exec("CREATE TABLE IF NOT EXISTS ws_bot_inbox (bot TEXT NOT NULL, note_key TEXT NOT NULL, note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, area TEXT, sender TEXT, at INTEGER NOT NULL, ask INTEGER NOT NULL DEFAULT 0, read_at INTEGER, thread TEXT, PRIMARY KEY (bot, note_key))");
  sql.exec("INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, sender, at, thread) VALUES ('grok-bot', 'n1', 'n1', 'projects/plan.md', 'comment', '@ada', ?, 'k7f2')", NOW - 1000);
  sql.exec("INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, sender, at) VALUES ('grok-bot', 'n2', 'n2', 'areas/x/mail/a.md', 'mail', '@ada', ?)", NOW - 1000);
  notes.set("n1", { path: "projects/plan.md", text: BODY });
  assert.equal(moveBotCommentItems(sql, pings), 1);
  assert.equal(moveBotCommentItems(sql, pings), 0);
  assert.equal(inbox("grok-bot").items.length, 1);
  const left = sql.exec("SELECT kind FROM ws_bot_inbox").toArray().map((row) => row.kind);
  assert.deepEqual(left, ["mail"]);
});

test("a delegate is only a bot the person owns", () => {
  const facts = {
    props: ({ paths }) => ({
      props: paths.map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: path.endsWith("/nora.md") ? { kind: "person", holder: "@nora", delegate: "Grok Bot" } : { kind: "person", holder: "@kim", delegate: "Grok Bot" } }) })),
    }),
  };
  const bots = { cardOf: (name) => (name === "Grok Bot" ? { slug: "grok-bot", path: "bots/nora/grok-bot/about.md", ownerFolder: "nora", props: { holder: "Grok Bot" } } : null) };
  assert.equal(delegateOf(bots, facts, "areas", "@nora"), "grok-bot");
  // Anyone can write @kim's card; it can't send @kim's mentions to Nora's bot.
  assert.equal(delegateOf(bots, facts, "areas", "@kim"), null);
});

test("personSees judges a member by their own rows and fails closed where the object can't decide", () => {
  const rules = { folders: [{ prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] };
  const store = (memberRole) => ({
    rows: { home: () => "object", rules: () => rules },
    members: { home: () => "object", member: (id) => (id === "u1" && memberRole ? { userId: "u1", role: memberRole, groups: [] } : null), groupTokens: () => new Set() },
    access: { judgedNaming: () => [] },
  });
  assert.equal(personSees(store("member"), "u1", "projects/plan.md"), true);
  assert.equal(personSees(store("member"), "u1", "private/mine.md"), false);
  assert.equal(personSees(store("owner"), "u1", "private/mine.md"), true);
  assert.equal(personSees(store(null), "u1", "projects/plan.md"), false, "a stranger with no grant");
  assert.equal(personSees({ ...store("member"), rows: { home: () => "bucket", rules: () => rules } }, "u1", "projects/plan.md"), null);
});

test("the workspace object lists a reader's comments at their clearance, and checks a mention", { skip }, async () => {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const { sql, transact } = durableSqlite();
    const waits = [];
    const state = {
      id: { toString: () => "object-comment-pings" },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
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
    // A personal workspace: its own person owns every note in it and opens them all.
    store.members.setMeta("identity", { slug: "ada", kind: "personal" });
    const call = async (op, body) =>
      await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(body) }))).json();
    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.allSettled(waits.splice(0));
      }
    };
    const shared = start(BODY, { author: "@kim", body: "new thread here", at: new Date().toISOString() });
    await call("ws.create", { workspaceId: "ws_fake", path: "projects/plan.md", noteId: "0199a000-0000-7000-8000-0000000000d1", key: "notes/0199a000-0000-7000-8000-0000000000d1.md", text: shared.text, tier: "team", at: 5 });
    const hidden = start(BODY, { author: "@kim", body: "private thread", at: new Date().toISOString() });
    await call("ws.create", { workspaceId: "ws_fake", path: "private/mine.md", noteId: "0199a000-0000-7000-8000-0000000000d2", key: "notes/0199a000-0000-7000-8000-0000000000d2.md", text: hidden.text, tier: "private", at: 6 });
    await settle();

    const reader = { handle: "@ada", userId: "u_ada" };
    const team = await call("ws.comments.inbox", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", reader });
    assert.equal(team.served, true, JSON.stringify(team));
    assert.deepEqual(team.items.map(({ path, reason, text, unread }) => ({ path, reason, text, unread })), [{ path: "projects/plan.md", reason: "owner", text: "new thread here", unread: true }]);
    assert.deepEqual(team.counts, { total: 1, unread: 1, overdue: 0 });
    assert.doesNotMatch(JSON.stringify(team), /private thread/);
    const owner = await call("ws.comments.inbox", { workspaceId: "ws_fake", scope: "private", groups: [], audience: "member", reader });
    assert.equal(owner.counts.total, 2);

    // A mention check: the workspace's own person may open it; somebody the object does not know may not.
    const checked = await call("ws.comments.check", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", path: "projects/plan.md", names: ["ada", "stranger"] });
    assert.deepEqual(checked.names, [{ name: "@ada", kind: "person", ok: true }, { name: "@stranger", kind: "person", ok: false, unknown: true }]);
    // A note the caller can't open answers as one that is not there.
    const hiddenCheck = await call("ws.comments.check", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", path: "private/mine.md", names: ["ada"] });
    assert.equal(hiddenCheck.found, false);

    // Answering it from the gateway (a reply through write) marks it answered.
    const answered = await call("ws.comments.answer", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", path: "projects/plan.md", thread: shared.id, reader });
    assert.equal(answered.answered, 1);
    const after = await call("ws.comments.inbox", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", reader });
    assert.equal(after.counts.unread, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// Sabotage, confirmed: the age left out of `itemsOf` fails this, since old rows are now deleted only now and then.
test("an item past the time it is kept is not listed, though its row goes later", { skip }, () => {
  const { pings, tick } = world();
  pings.ping({ who: "@kim", noteId: "n1", thread: "aaaa", commentKey: "c1", reason: "mention" });
  assert.equal(pings.itemsOf("@kim").length, 1);
  tick(31 * 24 * 60 * 60 * 1000);
  pings.ping({ who: "@kim", noteId: "n1", thread: "bbbb", commentKey: "c2", reason: "mention" });
  assert.deepEqual(pings.itemsOf("@kim").map((item) => item.thread), ["bbbb"]);
});
