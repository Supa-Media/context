// Agent Mail's five reads off the rows (`src/workspaceStore/mailRows/reads.js`, SUPA-292), on made-up mail at ten times
// the busiest workspace's size (`seed.js`): what they answer, what one costs, and who may see what.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The note judge in `contextOf` `sees` answering yes → the three attack cases about access fail.
//  2. `hidden` dropped from `closedCount` → "a thread moved to an archive copy" fails.
//  3. `pageOf` counting a stepped-over row toward the page → "hidden notes leave no gap" fails.
//  4. A cursor's `<` made `<=` → "a cursor stays put when new mail arrives" fails.
//  5. The index on `recipient` dropped → "each read walks an index" fails.
//  6. The seat dropped from who an ask is owed by → "asks: every one of them" fails.
//  7. `closes_at` ignored in `standing` → "a quiet thread reads closed" fails.
//  8. `threadsWith` not judging the message's copy → "a thread moved to an archive copy" fails.
//  9. `m.note_id = ?` dropped from it → "by the words in them" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { obligations } from "../src/workspaceStore/obligations.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { MAIL_ROW_TABLES as T, PAGE, seqOf } from "../src/workspaceStore/mailRows/schema.js";
import { askCounts, serveMailRowAsk, standing } from "../src/workspaceStore/mailRows/reads.js";
import { seedMail } from "../src/workspaceStore/mailRows/seed.js";
import { snippetOf, wordsMatch } from "../src/workspaceStore/mailRows/search.js";
import { spoken } from "../src/workspaceStore/mailRows/words.js";

const HOUR = 3_600_000;
const all = (cursor) => cursor.toArray();

/** The bots' cards, as `botDirectory.js` reads them: everyone the seed names has one, and the planner and the bug bot. */
const card = (slug, holder) => ({ path: `bots/ada/${slug}/about.md`, folder: `bots/ada/${slug}`, slug, ownerFolder: "ada", props: { bot: slug, holder } });
const CARDS = [...["ada", "bao", "cyd", "dee", "eli", "fay", "gus", "hal", "ivy", "jon", "kit", "lou"].map((name) => card(name, name)), card("planner", "Planner Bot"), card("bug-basher", "Bug Basher · Triage")];

/** The seeded rows as a workspace object holds them, with every statement asked of it recorded. */
function worldOf(seed) {
  const { sql: bare } = durableSqlite();
  const log = [];
  const sql = {
    exec(query, ...binds) {
      const cursor = bare.exec(query, ...binds);
      log.push({ query, binds, rows: /^\s*SELECT/i.test(query) ? cursor.toArray().length : 0 });
      return cursor;
    },
  };
  const made = seedMail(bare, seed);
  const byId = new Map(made.notes.map((note) => [note.noteId, { noteId: note.noteId, path: note.path }]));
  const rows = { byNoteId: (id) => byId.get(id) ?? null, byPath: (path) => [...byId.values()].find((row) => row.path === path) ?? null };
  const store = { sql, rows, objects: { head: () => ({ etag: "seed-1" }) }, mailRows: workspaceMailRows(sql, { CONTEXT_MAIL_ROWS: "on" }, { rows }), areaRoutines: { bots: { cards: () => CARDS } } };
  return { store, sql: bare, log, made, byId, now: made.end + HOUR };
}
const big = worldOf({ times: 10, threads: 12 });
const small = worldOf({ times: 1, threads: 12 });

const everything = { sees: () => true };
const nothing = { sees: () => false };
const without = (paths) => ({ sees: (row) => !paths.has(row.path) });
const ADA = { grantId: "g-1", helper: "ada" };
const ask = (w, fields, { who = ADA, judge = everything, now = w.now } = {}) => serveMailRowAsk(w.store, { ...who, ...fields }, judge, { now });

/** Every page of a list, following `next` to its end. */
function pages(w, fields, key, options = {}) {
  const items = [];
  let next = null;
  let turns = 0;
  do {
    const answer = ask(w, { ...fields, ...(next === null ? {} : { next }) }, options);
    assert.equal(answer.served, true);
    assert.ok(answer[key].length <= PAGE);
    items.push(...answer[key]);
    next = answer.next;
    turns += 1;
    assert.ok(turns < 400, "paging never ends");
  } while (next !== null);
  return items;
}
const unique = (list) => new Set(list).size === list.length;

test("off, unknown or malformed: not served, or refused, never guessed", () => {
  assert.deepEqual(serveMailRowAsk({ mailRows: null }, { ask: "chats", view: "inbox" }, everything), { served: false });
  assert.deepEqual(ask(big, { ask: "everything" }), { served: false });
  const bad = { served: true, error: "invalid_request" };
  for (const fields of [{ ask: "chats" }, { ask: "chats", view: "all" }, { ask: "threads" }, { ask: "threads", chat: "x", closed: "yes" }, { ask: "threads", chat: "x", q: 7 }, { ask: "threads", chat: "x", q: "x".repeat(201) }, { ask: "threads", chats: ["x"], q: "x" }, { ask: "thread" }, { ask: "search" }, { ask: "search", q: "x".repeat(201) }, { ask: "asks", next: "{}" }, { ask: "chats", view: "inbox", next: "nonsense" }, { ask: "chats", view: "inbox", next: 7 }, { ask: "thread", thread: "x", path: 3 }]) {
    assert.deepEqual(ask(big, fields), bad, JSON.stringify(fields));
  }
});

test("inbox is every chat with the reader in it, once, newest first; team is every other one", () => {
  const inbox = pages(big, { ask: "chats", view: "inbox" }, "chats");
  const mine = new Set(big.made.notes.filter((note) => note.sides.includes("ada")).map((note) => note.chat));
  assert.deepEqual(new Set(inbox.map((chat) => chat.chat)), mine);
  assert.ok(unique(inbox.map((chat) => chat.chat)));
  assert.deepEqual(inbox.map((chat) => chat.last_at), inbox.map((chat) => chat.last_at).sort((a, b) => b - a));
  const team = pages(big, { ask: "chats", view: "team" }, "chats");
  assert.equal(team.length + inbox.length, new Set(big.made.notes.map((note) => note.chat)).size);
  assert.ok(team.every((chat) => !mine.has(chat.chat)));
  const first = inbox[0];
  assert.equal(first.with.length, 1);
  assert.notEqual(first.with[0].id, "ada");
  assert.deepEqual(Object.keys(first).sort(), ["chat", "last_at", "note", "overdue", "section", "title", "unread", "unread_count", "waiting", "waiting_on", "waiting_on_you", "with"]);
});

test("a chat waits on the reader, on somebody else, or on nobody, as its open asks say now", () => {
  const live = (chat) => all(big.sql.exec(`SELECT waiting_on FROM ${T.threads} WHERE chat = ? AND state = 'waiting' AND closes_at > ?`, chat, big.now)).map((row) => row.waiting_on);
  const seen = new Set();
  for (const chat of pages(big, { ask: "chats", view: "inbox" }, "chats")) {
    const waits = live(chat.chat);
    const want = waits.includes("ada") ? "you" : waits.length > 0 ? "other" : null;
    assert.equal(chat.waiting, want);
    assert.equal(chat.waiting_on_you, waits.filter((who) => who === "ada").length);
    assert.equal(chat.waiting_on === null, want === null);
    seen.add(want);
  }
  assert.ok(seen.has(null), "a quiet chat was looked at");
  // A thread quiet past its closing time waits on nobody, though its row still says waiting.
  const late = ask(big, { ask: "chats", view: "inbox" }, { now: big.now + 30 * 24 * HOUR });
  assert.ok(late.chats.every((chat) => chat.waiting === null && chat.waiting_on_you === 0));
});

test("a chat's threads: open and closed together are all of them, and closed_count is the closed ones", () => {
  for (const now of [big.now, big.made.end - 10 * 24 * HOUR]) {
    for (const note of big.made.notes.slice(0, 12)) {
      const open = pages(big, { ask: "threads", chat: note.chat }, "threads", { now });
      const closed = pages(big, { ask: "threads", chat: note.chat, closed: true }, "threads", { now });
      assert.equal(open.length + closed.length, 12);
      assert.ok(unique([...open, ...closed].map((thread) => thread.thread)));
      assert.ok(open.every((thread) => thread.state !== "closed") && closed.every((thread) => thread.state === "closed"));
      assert.equal(ask(big, { ask: "threads", chat: note.chat }, { now }).closed_count, closed.length);
      assert.deepEqual(closed.map((thread) => thread.last_at), closed.map((thread) => thread.last_at).sort((a, b) => b - a));
    }
  }
});

test("a chat's done threads by the words in them: theirs alone, newest first, a page at a time", () => {
  const w = worldOf({ times: 1, threads: 120 });
  const note = w.made.notes[0];
  const fields = { ask: "threads", chat: note.chat, closed: true };
  const [first, second, ...rest] = pages(w, fields, "threads").map((thread) => thread.thread);
  assert.ok(rest.length > PAGE);
  const say = (thread, words) => w.sql.exec(`UPDATE ${T.words} SET text = ? WHERE rowid = (SELECT MIN(seq) FROM ${T.messages} WHERE thread = ?)`, words, thread);
  say(second, "the quokka budget");
  say(first, "a quokka alone");
  const found = (q) => ask(w, { ...fields, q });
  assert.deepEqual(found("QUOKKA").threads.map((thread) => thread.thread), [first, second]);
  assert.deepEqual(found("quokka bud").threads.map((thread) => thread.thread), [second]);
  assert.deepEqual(found("?!").threads, []);
  assert.deepEqual(ask(w, { ask: "threads", chat: note.chat, q: "quokka" }).threads, []);
  assert.equal(found("quokka").closed_count, ask(w, fields).closed_count);
  const elsewhere = w.made.notes.find((each) => each.chat !== note.chat);
  assert.deepEqual(ask(w, { ...fields, chat: elsewhere.chat, q: "quokka" }).threads, []);
  for (const thread of rest) say(thread, "numbat");
  const all = pages(w, { ...fields, q: "numbat" }, "threads").map((thread) => thread.thread);
  assert.deepEqual(all, rest);
});

test("a quiet thread reads closed from its closing time on, by nobody", () => {
  const row = { state: "open", waiting_on: null, since: 1, closes_at: 100, closed_by: null, reason: null };
  assert.equal(standing(row, 99).state, "open");
  assert.deepEqual(standing(row, 100), { state: "closed", waiting_on: null, since: 100, closed_by: null, reason: "no new message for 24 hours" });
  assert.equal(standing({ ...row, state: "waiting", waiting_on: "ada" }, 100).waiting_on, null);
  assert.equal(standing({ ...row, state: "waiting", waiting_on: "ada", closes_at: null }, 1e15).state, "waiting");
});

test("one thread: its messages newest first, a page at a time, each once", () => {
  const w = worldOf({ notes: 1, threads: 1 });
  const { noteId, chat } = w.made.notes[0];
  const id = `${noteId}:t_000`;
  const base = w.made.end + 1000;
  for (let n = 0; n < 130; n += 1) w.sql.exec(`INSERT INTO ${T.messages} (seq, id, thread, note_id, chat, at, sender, recipient, kind, text) VALUES (?, ?, ?, ?, ?, ?, 'bao', 'ada', 'reply', ?)`, seqOf(base) + n, `${noteId}:${base}~${n}`, id, noteId, chat, base, `[topic: Long one] line ${n}`);
  const total = all(w.sql.exec(`SELECT COUNT(*) AS n FROM ${T.messages}`))[0].n;
  const messages = pages(w, { ask: "thread", thread: id }, "messages");
  assert.equal(messages.length, total);
  assert.ok(unique(messages.map((message) => message.message)));
  assert.equal(messages[0].text, "line 129", "the topic tag is not said again");
  const answer = ask(w, { ask: "thread", thread: id });
  assert.equal(answer.thread.note, w.made.notes[0].path);
  assert.equal(answer.thread.chat, chat);
  assert.equal(answer.thread.may_close, answer.thread.state !== "closed");
  assert.deepEqual(answer.people.ada, { id: "ada", name: "ada", seat: "", kind: "bot" });
  assert.deepEqual(answer.me, ["ada"]);
});

test("a cursor stays put when new mail arrives between two pages: nothing twice, nothing skipped", () => {
  const w = worldOf({ times: 1, notes: 132, threads: 3 });
  const before = pages(w, { ask: "chats", view: "team" }, "chats", { who: { helper: "zed" } });
  const first = ask(w, { ask: "chats", view: "team" }, { who: { helper: "zed" } });
  assert.equal(first.chats.length, PAGE);
  // A chat further down gets new mail, and moves to the top.
  const moved = before[PAGE + 20];
  const at = w.made.end + HOUR;
  w.sql.exec(`UPDATE ${T.notes} SET last_at = ? WHERE chat = ?`, at, moved.chat);
  const rest = pages(w, { ask: "chats", view: "team", next: undefined }, "chats", { who: { helper: "zed" } });
  assert.equal(rest[0].chat, moved.chat, "a new first page shows it on top");
  const after = [];
  for (let next = first.next; next !== null; ) {
    const answer = ask(w, { ask: "chats", view: "team", next }, { who: { helper: "zed" } });
    after.push(...answer.chats);
    next = answer.next;
  }
  const seen = [...first.chats, ...after].map((chat) => chat.chat);
  assert.ok(unique(seen));
  assert.deepEqual(seen, before.map((chat) => chat.chat).filter((chat) => chat !== moved.chat), "every other chat, in its place");
});

test("search: every word has to be there, the last may be half typed, and nothing typed is an operator", () => {
  const hits = pages(big, { ask: "search", q: "merged bloc" }, "hits").slice(0, 400);
  assert.ok(hits.length > PAGE);
  assert.ok(hits.every((hit) => /merged/.test(hit.snippet) && /blocked/.test(hit.snippet)));
  assert.deepEqual(hits.map((hit) => hit.at), hits.map((hit) => hit.at).sort((a, b) => b - a));
  for (const q of ['"', "* OR x", "NEAR(", "topic:x", "-draft", "a AND", "'; DROP TABLE x"]) assert.equal(ask(big, { ask: "search", q }).served, true, q);
  assert.equal(wordsMatch("--- !!"), null);
  assert.equal(wordsMatch('ship "it'), '"ship" "it"*');
  const from = ask(big, { ask: "search", q: "from:bao" });
  assert.ok(from.hits.length === PAGE && from.hits.every((hit) => hit.from === "bao"));
  assert.ok(ask(big, { ask: "search", q: "to:cyd draft" }).hits.every((hit) => /draft/.test(hit.snippet)));
  const nobody = ask(big, { ask: "search", q: "" });
  assert.deepEqual(nobody.hits, []);
  assert.deepEqual(nobody.found.map((person) => person.id).sort(), ["bao", "cyd", "dee", "eli", "fay", "gus", "hal", "ivy", "jon", "kit", "lou"]);
  assert.deepEqual(ask(big, { ask: "search", q: "ba" }).found.map((person) => person.id), ["bao"]);
  assert.equal(snippetOf(`${"word ".repeat(100)}needle here`, "needle").includes("needle"), true);
  assert.equal(spoken("[topic: Ship it] [also: role:pos-5, role:pos-9] Can you?"), "Can you?");
});

// ---- What one read costs.

/** One read's statements, and the rows they gave back. */
function costOf(w, fields, options) {
  ask(w, fields, options);
  w.log.length = 0;
  const answer = ask(w, fields, options);
  assert.equal(answer.served, true);
  assert.equal(answer.error, undefined);
  const items = ["chats", "threads", "messages", "hits"].reduce((most, key) => Math.max(most, Array.isArray(answer[key]) ? answer[key].length : 0), 0);
  return { asked: [...w.log], items, rows: w.log.reduce((sum, each) => sum + each.rows, 0) };
}
const READS = (w) => ({
  inbox: { ask: "chats", view: "inbox" },
  team: { ask: "chats", view: "team" },
  threads: { ask: "threads", chat: w.made.notes[0].chat },
  closed: { ask: "threads", chat: w.made.notes[0].chat, closed: true },
  thread: { ask: "thread", thread: `${w.made.notes[0].noteId}:t_000` },
  search: { ask: "search", q: "merged" },
  "from a name": { ask: "search", q: "from:bao" },
  "to a name": { ask: "search", q: "to:bao" },
  new: { ask: "new", path: w.made.notes[0].path, name: "ada", since: new Date(w.made.end - 24 * HOUR).toISOString() },
});

test("each read walks an index: no statement scans or sorts a mail table", () => {
  for (const [name, fields] of Object.entries({ ...READS(big), asks: { ask: "asks" } })) {
    for (const { query, binds } of costOf(big, fields).asked) {
      if (!/ws_mail_|ws_obligations/.test(query) || /sqlite_master/.test(query)) continue;
      const plan = all(big.sql.exec(`EXPLAIN QUERY PLAN ${query}`, ...binds)).map((row) => row.detail);
      for (const step of plan) {
        // The team list's own index, read from its end, and the words table's own match, are the two walks.
        const walks = /^SCAN (ws_mail_notes USING (COVERING )?INDEX ws_mail_notes_last|w VIRTUAL TABLE INDEX|json_each|o USING (COVERING )?INDEX ws_obligations_asks)/.test(step);
        assert.ok(walks || !/^SCAN /.test(step), `${name}: ${step}\n${query}`);
        // Reading back from a time through everybody's messages is a scan by another name.
        assert.ok(!/^SEARCH (m|ws_mail_messages) USING INTEGER PRIMARY KEY \(rowid<\?\)/.test(step), `${name}: ${step}\n${query}`);
        assert.ok(!/TEMP B-TREE/.test(step), `${name}: ${step}\n${query}`);
      }
    }
  }
});

test("a page of chats asks few questions: each runs on the one thread every reader of the workspace waits for", () => {
  // Every statement counts, however few rows it gives: 447 for Inbox and 384 for Team before each note was looked up once.
  for (const name of ["inbox", "team"]) {
    const { asked, items } = costOf(big, READS(big)[name]);
    assert.equal(items, PAGE);
    assert.ok(asked.length <= PAGE * 6 + 10, `${name}: ${asked.length} statements for ${items} chats`);
    const twice = asked.map(({ query, binds }) => JSON.stringify([query, binds])).filter((each, at, every) => /ws_mail_sides|FROM ws_rows WHERE note_id/.test(each) && every.indexOf(each) !== at);
    assert.deepEqual(twice, [], `${name}: a note, or who is in it, looked up again`);
  }
});

test("each read costs about its page, and no more at ten times the mail", () => {
  for (const name of Object.keys(READS(big))) {
    const [one, ten] = [costOf(small, READS(small)[name]), costOf(big, READS(big)[name])];
    // A page's items, and a few small rows about each (its sides, its state, who it waits on).
    const each = name === "inbox" || name === "team" ? 14 : 5;
    assert.ok(ten.rows <= (PAGE + 1) * each, `${name}: ${ten.rows} rows`);
    assert.ok(ten.items <= PAGE && ten.rows / (ten.items + 1) <= (one.rows / (one.items + 1)) * 1.5 + 1, `${name}: ${one.rows} rows for ${one.items}, then ${ten.rows} for ${ten.items}`);
    assert.ok(ten.asked.every(({ query, rows }) => rows <= PAGE + 1 || /ws_obligations/.test(query)), `${name}: one statement gave back more than a page`);
  }
});

// ---- Who may see what.

const HELD = new Set(big.made.notes.filter((_, n) => n % 3 === 0).map((note) => note.path));
const heldChats = new Set(big.made.notes.filter((note) => HELD.has(note.path)).map((note) => note.chat));
const heldIds = big.made.notes.filter((note) => HELD.has(note.path)).map((note) => note.noteId);

test("attack: a reader with no access lists, counts, opens and finds nothing", () => {
  const options = { judge: nothing };
  for (const view of ["inbox", "team"]) {
    const answer = ask(big, { ask: "chats", view }, options);
    assert.deepEqual([answer.chats, answer.next, answer.notes, { ...answer.people }], [[], null, {}, {}]);
  }
  const { chat, noteId, path } = big.made.notes[0];
  const missing = { served: true, found: false };
  assert.deepEqual(ask(big, { ask: "threads", chat }, options), missing);
  assert.deepEqual(ask(big, { ask: "threads", chat: "no--such" }, options), missing, "and a chat that is not there says the same");
  assert.deepEqual(ask(big, { ask: "thread", thread: `${noteId}:t_000` }, options), missing);
  assert.deepEqual(ask(big, { ask: "thread", thread: `${noteId}:t_zzz` }, options), missing);
  for (const fields of [{ ask: "new", path, name: "ada" }, { ask: "threads", path }, { ask: "thread", path, thread: "t_000" }]) {
    assert.deepEqual(ask(big, fields, options), { served: false });
    assert.deepEqual(ask(big, { ...fields, path: "inbox/mail/none.md" }, options), { served: false });
  }
  const search = ask(big, { ask: "search", q: "merged" }, options);
  assert.deepEqual([search.hits, search.found, search.next], [[], [], null]);
  assert.deepEqual(ask(big, { ask: "search", q: "" }, options).found, [], "nobody is named from mail they may not see");
});

test("a note's path gives the chat its mail is shown in, and that chat's threads open by the note's id", () => {
  const { path, noteId, chat } = big.made.notes[0];
  const there = ask(big, { ask: "chat", at: path });
  assert.deepEqual([there.chat, there.note_id, there.note], [chat, noteId, path]);
  assert.ok(there.with.length > 0);
  assert.equal(ask(big, { ask: "thread", thread: `${there.note_id}:t_000` }).thread.note, path);
  for (const at of [undefined, "", 3, "x".repeat(600)]) assert.equal(ask(big, { ask: "chat", at }).chat, undefined);
});

test("attack: a path tells nothing of a note held back: it is the answer for one that isn't there", () => {
  const { path } = big.made.notes[0];
  const missing = { served: true, found: false };
  assert.deepEqual(ask(big, { ask: "chat", at: "inbox/mail/none.md" }), missing);
  assert.deepEqual(ask(big, { ask: "chat", at: path }, { judge: nothing }), missing);
  assert.deepEqual(ask(big, { ask: "chat", at: path }, { judge: without(new Set([path])) }), missing);
});

test("attack: hidden notes leave no gap: pages stay full, counts and cursors name only what is shown", () => {
  const judge = without(HELD);
  for (const view of ["inbox", "team"]) {
    const first = ask(big, { ask: "chats", view }, { judge });
    if (first.next !== null) {
      assert.equal(first.chats.length, PAGE, "a page short of its size would say something was taken out");
      assert.ok(!heldIds.some((id) => first.next.includes(id)), "a cursor names no hidden note");
    }
    const listed = pages(big, { ask: "chats", view }, "chats", { judge });
    assert.ok(listed.length > 0 && listed.every((chat) => !heldChats.has(chat.chat)));
    assert.ok(!heldIds.some((id) => JSON.stringify(first).includes(id)));
  }
  const hits = ask(big, { ask: "search", q: "merged" }, { judge });
  assert.equal(hits.hits.length, PAGE);
  assert.ok(hits.hits.every((hit) => !HELD.has(hit.note)) && !heldIds.some((id) => JSON.stringify(hits).includes(id)));
  // A hidden thread's id as a cursor or a name opens nothing.
  assert.deepEqual(ask(big, { ask: "thread", thread: `${heldIds[0]}:t_000`, next: JSON.stringify({ at: 1e15, id: "" }) }, { judge }), { served: true, found: false });
});

test("attack: a thread moved to an archive copy the reader may not see is not listed, opened, found or counted", () => {
  const w = worldOf({ notes: 2, threads: 12 });
  const [live, copy] = w.made.notes;
  const id = `${live.noteId}:t_003`;
  for (const table of [T.threads, T.messages]) w.sql.exec(`UPDATE ${table} SET archived = ? WHERE ${table === T.threads ? "id" : "thread"} = ?`, copy.noteId, id);
  w.sql.exec(`UPDATE ${T.threads} SET state = 'closed', topic = 'zebra plans' WHERE id = ?`, id);
  const judge = without(new Set([copy.path]));
  const closed = (options) => ask(w, { ask: "threads", chat: live.chat, closed: true }, options);
  assert.ok(closed().threads.some((thread) => thread.thread === id));
  const [seen, held] = [closed(), closed({ judge })];
  assert.equal(held.closed_count, seen.closed_count - 1);
  assert.equal(held.threads.length, held.closed_count);
  assert.ok(!JSON.stringify(held).includes("zebra") && !JSON.stringify(held).includes(copy.noteId));
  // Its words find it for whoever may see the copy, and nobody else.
  w.sql.exec(`UPDATE ${T.words} SET topic = 'zebra plans' WHERE rowid IN (SELECT seq FROM ${T.messages} WHERE thread = ?)`, id);
  const zebra = (options) => ask(w, { ask: "threads", chat: live.chat, closed: true, q: "zebra" }, options).threads.map((thread) => thread.thread);
  assert.deepEqual([zebra(), zebra({ judge })], [[id], []]);
  // Nor by words of its own that moved, where the thread itself has not.
  w.sql.exec(`UPDATE ${T.threads} SET archived = NULL WHERE id = ?`, id);
  assert.deepEqual([zebra(), zebra({ judge })], [[id], []]);
  w.sql.exec(`UPDATE ${T.threads} SET archived = ? WHERE id = ?`, copy.noteId, id);
  assert.deepEqual(ask(w, { ask: "thread", thread: id }, { judge }), { served: true, found: false });
  assert.ok(!pages(w, { ask: "search", q: "from:ada" }, "hits", { judge }).some((hit) => hit.thread === id));
});

test("attack: who is asking is never the request's to say", () => {
  // The object reads it from the session's fields; an ask that names somebody else in its own words changes nothing.
  const plain = ask(big, { ask: "chats", view: "inbox" });
  const lied = ask(big, { ask: "chats", view: "inbox", as: "bao", who: "bao", person: "bao", name: "bao" });
  assert.deepEqual(lied, plain);
});

test("another workspace's mail is another object's: this one answers only from its own", () => {
  const other = worldOf({ notes: 3, threads: 2, seed: 9 });
  const stranger = big.made.notes[200];
  assert.deepEqual(ask(other, { ask: "threads", chat: stranger.chat }), { served: true, found: false });
  assert.deepEqual(ask(other, { ask: "thread", thread: `${stranger.noteId}:t_000` }), { served: true, found: false });
  assert.equal(pages(other, { ask: "chats", view: "team" }, "chats", { who: { helper: "zed" } }).length, 3);
});

// ---- Positions, people, unread and asks.

const ME = "acct-reader-01";
const THEM = "acct-other-02";
const seat = (id, kind, actor, parent, title) => ({ id, kind, actor, parent, title, areas: ["ops"], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "human", ME, null, "Chief"), seat("pos-2", "bot", "planner", "pos-1", "Planner"), seat("pos-3", "human", THEM, "pos-2", "Designer"), seat("pos-4", "bot", null, "pos-1", "Writer")];
const PERSON = { userId: ME, handles: ["@ada"] };

/** Seats, and one direct chat with each side given, whose one thread waits on its first. */
function office(chats) {
  const w = worldOf({ notes: chats.length, threads: 1 });
  seedSeats(w.store.sql, SEATS);
  chats.forEach((sides, n) => {
    const { noteId } = w.made.notes[n];
    w.sql.exec(`DELETE FROM ${T.sides} WHERE note_id = ?`, noteId);
    const chat = sides.map((side) => side.replace(/^role:/, "")).join("--");
    for (const table of [T.notes, T.threads, T.messages]) w.sql.exec(`UPDATE ${table} SET chat = ? WHERE note_id = ?`, chat, noteId);
    for (const side of sides) w.sql.exec(`INSERT INTO ${T.sides} (side, last_at, note_id) VALUES (?, ?, ?)`, side, w.now, noteId);
    w.sql.exec(`UPDATE ${T.notes} SET last_at = ? WHERE note_id = ?`, w.now, noteId);
    w.sql.exec(`UPDATE ${T.threads} SET state = 'waiting', waiting_on = ?, opened_by = ?, last_from = ?, last_at = ?, closes_at = NULL WHERE note_id = ?`, sides[0], sides[1], sides[1], w.now, noteId);
  });
  return w;
}

test("a position's mail is its holder's: an ask sent to the seat waits on them, and a vacant seat is still a side", () => {
  const w = office([["role:pos-1", "pos-4"], ["pos-1", "planner"], ["planner", "pos-3"]]);
  const inbox = ask(w, { ask: "chats", view: "inbox" }, { who: PERSON });
  assert.equal(inbox.chats.length, 2);
  assert.ok(inbox.chats.every((chat) => chat.waiting === "you" && chat.waiting_on === "pos-1" && chat.waiting_on_you === 1));
  assert.deepEqual(inbox.me, ["@ada", "pos-1"]);
  const sides = inbox.chats.flatMap((chat) => chat.with);
  assert.deepEqual(sides.find((side) => side.id === "pos-4"), { id: "pos-4", name: "Writer", seat: "", kind: "bot" });
  assert.deepEqual(sides.find((side) => side.id === "planner"), { id: "planner", name: "Planner Bot", seat: "Planner", kind: "bot" });
  assert.ok(inbox.chats.every((chat) => chat.section === "directs"));
  assert.ok(!JSON.stringify(inbox).includes(ME) && !JSON.stringify(ask(w, { ask: "chats", view: "team" }, { who: PERSON })).includes(THEM), "no account id is ever said");
  // A position note the reader may not see keeps its title.
  const held = ask(w, { ask: "chats", view: "inbox" }, { who: PERSON, judge: without(new Set(["organization/positions/pos-2.md"])) });
  assert.ok(!JSON.stringify(held).includes('"seat":"Planner"'));
});

test("unread is what came after the person last looked, never their own, and nothing before anything is known", () => {
  const w = office([["pos-1", "planner"]]);
  const id = `${w.made.notes[0].noteId}:t_000`;
  const unread = (who = PERSON) => ask(w, { ask: "chats", view: "inbox" }, { who }).chats[0].unread;
  const saw = (thread, at, who = ME) => w.sql.exec(`INSERT OR REPLACE INTO ${T.seen} (who, thread, seen_at) VALUES (?, ?, ?)`, who, thread, at);
  const first = (who = PERSON) => ask(w, { ask: "chats", view: "inbox" }, { who }).first;
  assert.equal(unread(), false);
  assert.equal(first(), true, "their first look, on any device");
  assert.equal(first(ADA), false, "a bot has none");
  saw("", w.now - HOUR);
  assert.equal(first(), false);
  assert.equal(unread(), true);
  saw(id, w.now, THEM);
  assert.equal(unread(), true, "somebody else's look is not theirs");
  saw(id, w.now);
  assert.equal(unread(), false);
  saw(id, w.now - 1);
  w.sql.exec(`UPDATE ${T.threads} SET last_from = '@ada'`);
  assert.equal(unread(), false);
});

function asksWorld(count) {
  const w = office([["pos-1", "planner"], ["pos-3", "planner"]]);
  const owed = obligations(w.store.sql);
  const [mine, theirs] = w.made.notes.map((note) => note.noteId);
  for (let n = 0; n < count; n += 1) owed.open({ source: "mail", noteId: mine, thread: `t_${n}`, position: "pos-1", owedBy: n % 2 === 0 ? ME : "stand-in", at: w.now - n * 1000, due: n % 10 === 0 ? w.now - 1 : w.now + HOUR });
  owed.open({ source: "mail", noteId: theirs, thread: "t_000", position: "pos-3", owedBy: THEM, at: w.now - 5000 });
  owed.open({ source: "mail", noteId: mine, thread: "t_plan", position: "pos-2", owedBy: "planner", at: w.now - 5000 });
  return w;
}

test("asks: every one of them, a page at a time, late first; counted once, by the seat as much as by name", () => {
  const w = asksWorld(230);
  // One more: a thread of the made-up mail waits on the reader, with no obligation of its own.
  const counts = { you: 231, directs: 1, team: 1 };
  assert.deepEqual(askCounts(w.store, everything, PERSON, { now: w.now + 48 * HOUR }), counts);
  const got = { you: [], directs: [], team: [] };
  for (let next = undefined; next !== null; ) {
    const answer = ask(w, { ask: "asks", next }, { who: PERSON });
    assert.deepEqual(answer.counts, counts);
    assert.ok(answer.you.length + answer.directs.length + answer.team.length <= PAGE);
    for (const key of Object.keys(got)) got[key].push(...answer[key]);
    next = answer.next;
  }
  assert.deepEqual([got.you.length, got.directs.length, got.team.length], [231, 1, 1]);
  assert.ok(unique(got.you.map((each) => each.ask)) && got.you.filter((each) => /^ob-\d+$/.test(each.ask)).length === 230);
  assert.deepEqual(got.you.map((each) => each.overdue), [...Array(23).fill(true), ...Array(208).fill(false)]);
  assert.equal(got.team[0].topic, all(w.sql.exec(`SELECT topic FROM ${T.threads} WHERE id = ?`, got.team[0].thread))[0].topic);
  assert.ok(!JSON.stringify(got).includes("acct-"), "no account id");
  // The holder of nothing, and a reader who may not open the notes, owe and learn nothing.
  assert.deepEqual(askCounts(w.store, nothing, PERSON, { now: w.now }), { you: 0, directs: 0, team: 0 });
  assert.deepEqual(askCounts(w.store, everything, { userId: "acct-nobody" }, { now: w.now }), { you: 0, directs: 0, team: 0 });
  assert.deepEqual(askCounts(w.store, everything, {}, { now: w.now }), { you: 0, directs: 0, team: 0 });
});

test("a bot's new mail: after what it read, to it or to everyone, and only from rows as new as the note", () => {
  const w = worldOf({ notes: 1, threads: 6 });
  const { path, noteId } = w.made.notes[0];
  const everythingNew = ask(w, { ask: "new", path, name: "ada" });
  const want = all(w.sql.exec(`SELECT id FROM ${T.messages} WHERE recipient = 'ada' ORDER BY seq`)).map((row) => row.id);
  assert.deepEqual(everythingNew.messages.map((message) => message.message), want);
  const half = everythingNew.messages[Math.floor(want.length / 2)];
  assert.deepEqual(ask(w, { ask: "new", path, name: "ada", since: new Date(half.at).toISOString() }).messages.map((message) => message.message), want.slice(want.indexOf(half.message) + 1));
  assert.equal(everythingNew.read_through, w.made.end);
  assert.deepEqual(everythingNew.joined, w.made.notes[0].sides);
  assert.ok(everythingNew.messages.every((message) => everythingNew.threads[message.thread]?.topic));
  // The note moved on and the rows have not: the caller reads the note.
  w.store.objects.head = () => ({ etag: "newer" });
  for (const fields of [{ ask: "new", name: "ada" }, { ask: "threads" }, { ask: "thread", thread: "t_000" }]) assert.deepEqual(ask(w, { ...fields, path }), { served: false });
  assert.equal(ask(w, { ask: "thread", thread: `${noteId}:t_000` }).thread.thread, `${noteId}:t_000`, "the page reads what the rows hold");
});

test("Needs you moves one level each day, preserves earlier recipients and stops at the top", () => {
  const w = asksWorld(0);
  const first = w.now - 5000;
  const page = (who, after, judge = everything) => serveMailRowAsk(w.store, { ...who, ask: "asks" }, judge, { now: first + after, leftFirst: true });
  const lead = { helper: "planner" };
  const original = { userId: THEM };
  const day = HOUR * 24;
  assert.equal(page(lead, day - 1).directs.length, 0);
  assert.equal(page(lead, day - 1).escalationIn, 1);
  const one = page(lead, day).directs[0];
  assert.deepEqual(one.escalation, ["Designer", "Planner Bot"]);
  assert.equal(one.escalatedToMe, true);
  assert.equal(page(PERSON, 2 * day - 1).team.length, 0);
  const top = page(PERSON, 2 * day);
  assert.equal(top.team.length, 1);
  assert.deepEqual(top.team[0].escalation, ["Designer", "Planner Bot", "Chief"]);
  assert.equal(top.team[0].ask, one.ask);
  assert.equal(page(lead, 5 * day).directs[0].ask, one.ask);
  assert.equal(page(original, 5 * day).you.find(x => x.ask === one.ask).escalatedToMe, false);
  assert.equal(page(PERSON, 5 * day, nothing).team.length, 0);
  const hidden = page(PERSON, 5 * day, { sees: ({path}) => path !== SEATS[1].path });
  assert.equal(hidden.team[0].escalation[1], "Private position");
  const row = w.sql.exec("SELECT id FROM ws_obligations WHERE owed_by = ?", THEM).toArray()[0];
  obligations(w.sql).settle(row.id, { by: ME, kind: "close", at: first + 5 * day });
  for (const who of [PERSON, lead, original]) {
    const answer = page(who, 6 * day);
    assert.ok(![...answer.you,...answer.directs,...answer.team].some(x => x.ask === one.ask));
  }
});
