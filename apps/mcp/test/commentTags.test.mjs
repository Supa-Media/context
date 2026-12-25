// A bot tagged in a note's comment hears it (`src/workspaceStore/commentTags.js`; Seyi, 2026-12-02): its check-in
// lists the note, the thread and the words, and its webhook is called when it has one. Fake values only.
//
// Sabotage: drop `inbox()?.add?.(...)` from `commentTags.js` → "a tag reaches the bot's check-in" fails; drop the
// `seen` bookkeeping → "told once" fails; drop `judge.sees` from `ws.bots.check` → "a note the reader can't see" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import { commentTags } from "../../../packages/shared/src/commentTags.cjs";
import { hookPayload } from "../../../packages/shared/src/botHooks.cjs";
import { commentTagWatch, FIRST_SEEN_FRESH_MS } from "../src/workspaceStore/commentTags.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { noCard } from "./cardRead.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-02T15:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function apply(text, outcome) {
  assert.equal(outcome.error, undefined, outcome.error);
  return comments.applyChanges(text, outcome.changes);
}

function commentOn(text, { author, body, at, quote = "launch" }) {
  const outcome = comments.addThread(text, { quote, author, body, at });
  return { text: apply(text, outcome), id: outcome.id };
}

function reply(text, { thread, author, body, at }) {
  return apply(text, comments.appendEvent(text, { thread, kind: "comment", author, body, at }));
}

test("which @names a comment tags", () => {
  assert.deepEqual(commentTags("@Grok-Bot can you and @steve-jobs. look? cc ada@example.test, see @supa/areas/x"), ["grok-bot", "steve-jobs"]);
  assert.deepEqual(commentTags("(@workhorse) @workhorse"), ["workhorse"]);
  assert.deepEqual(commentTags("no tags here"), []);
});

test("a comment call to a bot's webhook names the note and thread, never the words", () => {
  const payload = hookPayload({ type: "comment", workspace: "@acme", bot: "grok-bot", from: "@ada", area: "", note: "projects/plan.md", thread: "k7f2" });
  assert.equal(payload.type, "comment");
  assert.equal(payload.thread, "k7f2");
  assert.equal(payload.answer_in, "projects/plan.md");
  assert.match(payload.instructions, /action: "comment"/);
  assert.match(payload.instructions, /thread: "k7f2"/);
  assert.equal(Object.keys(payload).includes("text"), false);
  // A comment call carries its comment's key, the idempotency key a retry repeats.
  assert.equal(hookPayload({ type: "comment", workspace: "@acme", bot: "grok-bot", from: "@ada", note: "projects/plan.md", thread: "k7f2", comment_id: "k7f2|@ada|2026-12-02T14:00:00Z" }).comment_id, "k7f2|@ada|2026-12-02T14:00:00Z");
});

const CARDS = new Map([
  ["grok-bot", { slug: "grok-bot", path: "areas/bots/grok-bot/about.md", props: { holder: "Grok Bot", bot: "grok" } }],
  ["muse-wren", { slug: "muse", path: "areas/bots/wren/muse/about.md", props: { holder: "Muse", bot: "muse", mail_name: "muse-wren" } }],
]);

function world() {
  const notes = new Map();
  const told = [];
  let clock = NOW;
  const { sql } = durableSqlite();
  const pings = commentPings(sql, { now: () => clock });
  const added = () => pings.itemsOf(["grok-bot", "muse-wren"]);
  const watch = commentTagWatch(sql, {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: {
      get: (key) => {
        const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
        return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
      },
    },
    bots: () => ({ cardOfMail: (mail) => CARDS.get(mail) ?? null }),
    pings,
    tell: (message) => told.push(message),
    defer: () => {},
    now: () => clock,
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  return { told, added, save, tick: (ms) => (clock += ms) };
}

test("a tag reaches the bot's check-in and its webhook, once, with the thread", { skip }, () => {
  const { told, added, save } = world();
  const first = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: "@grok-bot can you check this?", at: iso(NOW - 60_000) });
  save("n1", "projects/plan.md", first.text);
  // The comment's key rides along, so a webhook retry is recognised as the same comment.
  // Its words go to the clearance gate (`hookClearance.js`, GB-276), which lets them leave only where the bot reads the note.
  assert.deepEqual(told, [{ type: "comment", bot: "grok-bot", area: "", note: "projects/plan.md", from: "@ada", thread: first.id, comment: `${first.id}|@ada|${iso(NOW - 60_000)}`, text: "@grok-bot can you check this?" }]);
  assert.equal(added().length, 1);
  assert.equal(added()[0].reason, "mention");
  assert.equal(added()[0].thread, first.id);
  assert.equal(added()[0].noteId, "n1");
  // Saved again, with an edit elsewhere: nobody is told twice.
  save("n1", "projects/plan.md", first.text.replace("Monday", "Tuesday"));
  assert.equal(told.length, 1);
  // A reply that tags another bot by its card's mail name tells that bot only.
  const replied = reply(first.text, { thread: first.id, author: "@ada", body: "and @muse-wren too", at: iso(NOW - 30_000) });
  save("n1", "projects/plan.md", replied);
  assert.deepEqual(told.map((each) => each.bot), ["grok-bot", "muse-wren"]);
});

// A comment dated later than now (a 2099 typed date) must not move the note's stored time past now, or every real
// comment after it would read as old and tell nobody.
test("a comment dated in the future does not silence the note for the real replies after it", { skip }, () => {
  const { told, save, tick } = world();
  const first = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: "@kim look at this", at: "2099-01-01T00:00:00Z" });
  save("n1", "projects/plan.md", first.text);
  tick(60_000);
  const replyAt = iso(NOW + 60_000);
  save("n1", "projects/plan.md", reply(first.text, { thread: first.id, author: "@ada", body: "@grok-bot and now?", at: replyAt }));
  assert.deepEqual(told.at(-1), { type: "comment", bot: "grok-bot", area: "", note: "projects/plan.md", from: "@ada", thread: first.id, comment: `${first.id}|@ada|${replyAt}`, text: "@grok-bot and now?" });
});

// A device 10 minutes fast writes a comment dated 10 minutes ahead; the note takes it at real time, so its stored time
// is held to now. A correct-clock reply dated 2 minutes after the fast one, and synced after the fast one was saved,
// is dated before that stored time: it is still news, and a note that has seen the fast comment must tell it.
test("a device 10 minutes fast: a correct-clock reply is told, also one that syncs after the fast comment was saved", { skip }, () => {
  const { told, save, tick } = world();
  const fast = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: "@kim ping", at: iso(NOW + 10 * 60_000) });
  tick(5 * 60_000);
  save("n1", "projects/plan.md", fast.text);
  // The reply was typed at +2 minutes on the correct clock; its device synced it at +6 minutes.
  const replyAt = iso(NOW + 2 * 60_000);
  tick(60_000);
  save("n1", "projects/plan.md", reply(fast.text, { thread: fast.id, author: "@ada", body: "@grok-bot after you", at: replyAt }));
  // Only the bot is ever told (a person's item is kept, not sent), and only the reply tags one.
  assert.deepEqual(told.map((each) => [each.bot, each.comment]), [["grok-bot", `${fast.id}|@ada|${replyAt}`]]);
});

test("an old comment pasted into a note seen before tells nobody", { skip }, () => {
  const { told, save } = world();
  let text = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@kim", body: "no tags", at: iso(NOW - 60_000) }).text;
  save("n1", "projects/plan.md", text);
  const pasted = commentOn(text, { author: "@ada", body: "@grok-bot an old ask", at: iso(NOW - 3 * 24 * 60 * 60 * 1000) });
  save("n1", "projects/plan.md", pasted.text);
  assert.deepEqual(told, []);
});

test("a person, Tex, an email address, the bot itself and an old thread tell nobody", { skip }, () => {
  const { told, save } = world();
  let text = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: "@kim and @tex, mail dev@acme.test", at: iso(NOW - 60_000) }).text;
  save("n1", "projects/plan.md", text);
  // The bot's own comment naming itself.
  text = commentOn("# Notes\n\nThe launch.\n", { author: "Grok Bot", body: "@grok-bot noted", at: iso(NOW - 30_000) }).text;
  save("n2", "projects/notes.md", text);
  // A note first seen here with a thread older than an hour (moved in, or saved before this shipped).
  text = commentOn("# Old\n\nThe launch.\n", { author: "@ada", body: "@grok-bot old ask", at: iso(NOW - FIRST_SEEN_FRESH_MS - 60_000) }).text;
  save("n3", "projects/old.md", text);
  assert.deepEqual(told, []);
});

test("the check-in shows a tag's words and how to answer in its thread", async () => {
  const store = {
    treeFacts: noCard,
    objectBots: {
      check: async () => ({
        previousAt: NOW - 60_000,
        items: [{ kind: "comment", note: "projects/plan.md", from: "@ada", at: NOW - 30_000, ask: true, thread: "k7f2", text: "@grok-bot can you check this?" }],
      }),
    },
  };
  const answer = await botCheckAnswer(store, "Grok Bot", null, NOW, async () => [{ bot: "grok-bot", name: "Grok Bot" }]);
  const said = answer.content[0].text;
  assert.match(said, /tagged in a comment by @ada/);
  assert.match(said, /projects\/plan\.md \(thread k7f2\): "@grok-bot can you check this\?"/);
  assert.match(said, /args: \{ action: "reply", thread: "k7f2", text \}/);
});

test("a delegate's check-in says whose mention it holds, and when it is overdue", async () => {
  const store = {
    treeFacts: noCard,
    objectBots: {
      check: async () => ({
        previousAt: NOW - 60_000,
        items: [{ kind: "comment", note: "projects/plan.md", from: "@kim", at: NOW - 5 * 60 * 60 * 1000, ask: true, thread: "k7f2", text: "@nora approve?", via: "@nora", overdue: true }],
      }),
    },
  };
  const said = (await botCheckAnswer(store, "Grok Bot", null, NOW, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(said, /mentioned in a comment for @nora \(you are their executive assistant\) by @kim/);
  assert.match(said, /OVERDUE/);
  assert.match(said, /answer it yourself only when you are highly confident of what @nora would say/);
});

const CARD = "---\nholder: Grok Bot\nkind: agent\nbot: grok\nbelongs_to: \"@ada\"\n---\n";
const OBJECT_RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "areas", visibility: "team" }, { prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }],
  notes: [],
};

test("the workspace object tells a tagged bot's webhook and its check-in, only where the reader may read", { skip }, async () => {
  const realFetch = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") });
    return new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const { sql, transact } = durableSqlite();
    const waits = [];
    const state = {
      id: { toString: () => "object-comment-tags" },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
      getWebSockets: () => [],
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
    };
    const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
    const store = object.ready();
    store.rows.pinWorkspace("ws_fake");
    store.rows.put(["areas", "areas/bots", "areas/bots/grok-bot", "projects", "private"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
    const cardId = "0199a000-0000-7000-8000-000000000001";
    const written = await store.objects.put(`notes/${cardId}.md`, CARD);
    store.rows.put([{ id: "row-card", noteId: cardId, path: "areas/bots/grok-bot/about.md", kind: "file", storageKey: `notes/${cardId}.md`, etag: written.etag, at: 2 }]);
    store.rows.putRules(OBJECT_RULES, "member");
    store.rows.setHome("object");
    store.rows.markBackfilled(1);
    const call = async (op, body) =>
      await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(body) }))).json();
    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.allSettled(waits.splice(0));
      }
    };
    const shared = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: "@grok-bot can you check the date?", at: new Date().toISOString() });
    const sharedId = "0199a000-0000-7000-8000-0000000000c1";
    await call("ws.create", { workspaceId: "ws_fake", path: "projects/plan.md", noteId: sharedId, key: `notes/${sharedId}.md`, text: shared.text, tier: "team", at: 5 });
    const hidden = commentOn("# Mine\n\nThe launch.\n", { author: "@ada", body: "@grok-bot private ask", at: new Date().toISOString() });
    const hiddenId = "0199a000-0000-7000-8000-0000000000c2";
    await call("ws.create", { workspaceId: "ws_fake", path: "private/mine.md", noteId: hiddenId, key: `notes/${hiddenId}.md`, text: hidden.text, tier: "private", at: 6 });
    await settle();

    const hooks = posted.filter((each) => each.url.endsWith("/gateway/bots/mail")).map((each) => each.body);
    assert.deepEqual(
      hooks.map(({ type, bot, note, thread, from }) => ({ type, bot, note, thread, from })),
      [
        { type: "comment", bot: "grok-bot", note: "projects/plan.md", thread: shared.id, from: "@ada" },
        { type: "comment", bot: "grok-bot", note: "private/mine.md", thread: hidden.id, from: "@ada" },
      ],
    );
    // Whether the bot's person (`belongs_to: "@ada"`) may open either note cannot be decided here (no members on this
    // object), so no words leave for either (GB-276, `hookClearance.js`): the call is what it was before.
    assert.doesNotMatch(JSON.stringify(hooks), /check the date|private ask/);

    // A member's connection checking in as the bot sees the team note, with its words, and not the private one.
    const answer = await call("ws.bots.check", { workspaceId: "ws_fake", bot: "grok-bot", scope: "team", groups: [], audience: "member" });
    assert.equal(answer.served, true, JSON.stringify(answer));
    assert.deepEqual(
      answer.items.map(({ kind, note, thread, text }) => ({ kind, note, thread, text })),
      [{ kind: "comment", note: "projects/plan.md", thread: shared.id, text: "@grok-bot can you check the date?" }],
    );
    assert.doesNotMatch(JSON.stringify(answer), /private ask/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("in its person's own workspace a tagged bot's webhook call carries a team note's words, never a private note's", { skip }, async () => {
  // GB-276: `belongs_to: "@ada"` in Ada's personal workspace opens every note there, but its grant may be team-scoped,
  // so only a note every member reads at team scope sends its words with the call (`hookClearance.js`).
  const realFetch = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") });
    return new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const { sql, transact } = durableSqlite();
    const waits = [];
    const state = {
      id: { toString: () => "object-comment-words" },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
      getWebSockets: () => [],
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
    };
    const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
    const store = object.ready();
    store.rows.pinWorkspace("ws_fake");
    store.members.setMeta("identity", { kind: "personal", slug: "ada" });
    store.rows.put(["areas", "areas/bots", "areas/bots/grok-bot", "projects", "private"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
    const cardId = "0199a000-0000-7000-8000-000000000001";
    const written = await store.objects.put(`notes/${cardId}.md`, CARD);
    store.rows.put([{ id: "row-card", noteId: cardId, path: "areas/bots/grok-bot/about.md", kind: "file", storageKey: `notes/${cardId}.md`, etag: written.etag, at: 2 }]);
    store.rows.putRules(OBJECT_RULES, "member");
    store.rows.setHome("object");
    store.rows.markBackfilled(1);
    const call = async (op, body) =>
      await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(body) }))).json();
    const words = `@grok-bot can you check the date? ${"x".repeat(5000)}`;
    const plan = commentOn("# Plan\n\nThe launch is Monday.\n", { author: "@ada", body: words, at: new Date().toISOString() });
    const planId = "0199a000-0000-7000-8000-0000000000d1";
    await call("ws.create", { workspaceId: "ws_fake", path: "projects/plan.md", noteId: planId, key: `notes/${planId}.md`, text: plan.text, tier: "team", at: 5 });
    const mine = commentOn("# Mine\n\nThe launch.\n", { author: "@ada", body: "@grok-bot private ask", at: new Date().toISOString() });
    const mineId = "0199a000-0000-7000-8000-0000000000d2";
    await call("ws.create", { workspaceId: "ws_fake", path: "private/mine.md", noteId: mineId, key: `notes/${mineId}.md`, text: mine.text, tier: "private", at: 6 });
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
    const hooks = posted.filter((each) => each.url.endsWith("/gateway/bots/mail")).map((each) => each.body);
    assert.deepEqual(hooks.map(({ note, thread }) => ({ note, thread })), [{ note: "projects/plan.md", thread: plan.id }, { note: "private/mine.md", thread: mine.id }]);
    assert.ok(hooks[0].text.startsWith("@grok-bot can you check the date?"));
    assert.equal(hooks[1].text, undefined);
    assert.doesNotMatch(JSON.stringify(hooks), /private ask/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
