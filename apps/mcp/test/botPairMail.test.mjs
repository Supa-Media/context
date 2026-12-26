/**
 * Bot-to-bot mail in one note per pair (`src/mail/botPairs.js`, `src/tools/notes/mailBotPair.js`,
 * `src/workspaceStore/mailAdopt.js`, `src/tools/mailBotPairs.js`; Dev2, 2026-12-16: "right now bot to bot lives in 2
 * places, causing issues, i'd like to migrate it so that it lives in one place").
 *
 * ## Sabotage record
 *
 * - No `botPairTarget` in `toolMailNote`: "a bot's line in the other bot's folder lands in their pair note" and "the
 *   answer in the asker's folder lands in the same note" fail (each half gets its own line again).
 * - `mergeMail` sorting by source instead of time: "two halves merge by time" fails.
 * - No marks in `adoptMail`: "the merged note wakes nobody" fails (the newest old line is told again).
 * - No obligation in `botMail.js` for a pair ask: "an ask between two bots is owed until answered" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { botFolderMail, botPairNames, botPairPath, isBotPair, mergeMail, pairNoteText } from "../src/mail/botPairs.js";
import { botPairTarget } from "../src/tools/notes/mailBotPair.js";
import { pairsOf, toolMailBotPairs, treeKeys } from "../src/tools/mailBotPairs.js";
import { adoptMail } from "../src/workspaceStore/mailAdopt.js";
import { groupMembersOf, groupNoteText } from "../src/mail/botGroups.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import mail from "../../../packages/shared/src/mail.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const noSqlite = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const card = (holder) => `---\nholder: ${holder}\nkind: agent\nbot: ${holder.toLowerCase()}\nbelongs_to: "@nora"\nreach: webhook\n---\n\n# ${holder}\n`;
const RULES = [{ prefix: "bots", vis: "team" }, { prefix: "inbox", vis: "team" }];

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

async function world(bots, { actor = {} } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/grok-bot/about.md", card("Grok"));
  await base.put("bots/nora/muse/about.md", card("Muse"));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }, { prefix: "inbox", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Grok · @nora", clientName: "Grok", grantId: "grant-1", role: "editor", name: "@nora", ...actor };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.botHooks = async () => ({ bot: null });
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  return { store, text };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const linesIn = async (text, key) => mail.parseMail((await text(key)) ?? "").events.filter((event) => event.kind === "mail");
const PAIR = "inbox/mail/direct/bot-grok-bot--bot-muse.md";

test("a pair note is named by the two bots, sorted, and nothing else is one", () => {
  assert.equal(botPairPath("muse", "grok-bot"), PAIR);
  assert.equal(botPairPath("grok-bot", "muse"), PAIR);
  assert.equal(botPairPath("muse", "muse"), null);
  assert.equal(botPairPath("Muse", "grok-bot"), null);
  assert.deepEqual(botPairNames(PAIR), ["grok-bot", "muse"]);
  assert.equal(botPairNames("inbox/mail/direct/bot-muse--bot-grok-bot.md"), null, "an unsorted name is no pair note");
  assert.equal(isBotPair("mail/direct/pos-1--pos-2.md"), false);
  assert.deepEqual(botFolderMail("bots/nora/muse/mail/grok-bot.md"), { folder: "bots/nora/muse", name: "grok-bot" });
  assert.deepEqual(botFolderMail("bots/muse/mail/grok-bot.md"), { folder: "bots/muse", name: "grok-bot" });
  assert.equal(botFolderMail("areas/finance/mail/grok-bot.md"), null, "an area's mail is the area's, not a bot's");
});

test("two halves merge by time, every line kept as written, so threads keep their ids", () => {
  let a = "# Mail with Muse\n";
  a = withMail(a, { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much is left?", at: "2026-12-10T10:00:00.000Z" });
  a = withMail(a, { from: "grok-bot", to: "muse", text: "Also:\n\nsecond paragraph", at: "2026-12-10T12:00:00.000Z" });
  let b = "# Mail with Grok\n";
  b = withMail(b, { from: "muse", kind: "joined", at: "2026-12-10T09:00:00.000Z" });
  b = withMail(b, { from: "muse", to: "grok-bot", text: "About 40%.", replyTo: "2026-12-10T10:00:00.000Z", at: "2026-12-10T11:00:00.000Z" });
  const before = new Map([...mail.parseMail(a).events, ...mail.parseMail(b).events].filter((e) => e.kind === "mail" && e.replyTo === null).map((e) => [e.at, e.thread]));
  const merged = mergeMail([a, b]);
  assert.equal(merged.count, 3);
  assert.deepEqual(merged.senders.sort(), ["grok-bot", "muse"]);
  const events = mail.parseMail(pairNoteText(["grok-bot", "muse"], merged)).events;
  assert.deepEqual(events.map((e) => e.at), ["2026-12-10T09:00:00.000Z", "2026-12-10T10:00:00.000Z", "2026-12-10T11:00:00.000Z", "2026-12-10T12:00:00.000Z"]);
  // The reply that sat in the other half now sits in its opener's thread; every opener keeps its id.
  const opener = events.find((e) => e.at === "2026-12-10T10:00:00.000Z");
  assert.equal(events.find((e) => e.at === "2026-12-10T11:00:00.000Z").thread, opener.thread);
  for (const e of events.filter((each) => each.kind === "mail" && each.replyTo === null)) assert.equal(e.thread, before.get(e.at));
  assert.equal(events[3].text, "Also:\n\nsecond paragraph", "a message's own blank lines are kept");
  assert.equal(merged.mailMark, "2026-12-10T12:00:00.000Z|grok-bot");
  assert.equal(merged.joinMark, "2026-12-10T09:00:00.000Z|muse");
  // Merging again with the pair note itself adds nothing.
  assert.equal(mergeMail([pairNoteText(["grok-bot", "muse"], merged), a, b]).count, 3);
});

test("a bot's line in the other bot's folder lands in their pair note", async () => {
  const { store, text } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "bots/nora/muse/mail/grok-bot.md", mail: { topic: "Budget", text: "How much is left?", to: "muse", kind: "ask", used: 1 } });
  assert.equal(result.isError, undefined, said(result));
  const lines = await linesIn(text, PAIR);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].from, "grok-bot");
  assert.equal(lines[0].to, "muse");
  assert.equal(await text("bots/nora/muse/mail/grok-bot.md"), null, "nothing lands in the old half");
  assert.match(said(result), /kept in inbox\/mail\/direct\/bot-grok-bot--bot-muse\.md/);
});

test("the answer in the asker's folder lands in the same note, in the same thread", async () => {
  const first = await world([{ bot: "grok-bot", name: "Grok" }]);
  await toolMailNote(first.store, "team", RULES, new PrivacyOverrides(), { path: "bots/nora/muse/mail/grok-bot.md", mail: { topic: "Budget", text: "How much is left?", to: "muse", kind: "ask", used: 1 } });
  const opener = (await linesIn(first.text, PAIR))[0];
  // Muse answers the old way, in Grok's folder under its own name.
  first.store.objectReading.client.mail.bound = async () => ({ served: true, bots: [{ bot: "muse", name: "Muse" }] });
  const asMuse = { ...first.store, actor: { ...first.store.actor, client: "Muse · @nora", grantId: "grant-2" } };
  Object.setPrototypeOf(asMuse, Object.getPrototypeOf(first.store));
  const reply = await toolMailNote(asMuse, "team", RULES, new PrivacyOverrides(), { path: "bots/nora/grok-bot/mail/muse.md", mail: { text: "About 40%.", to: "grok-bot", reply_to: opener.thread, used: 1 } });
  assert.equal(reply.isError, undefined, said(reply));
  const lines = await linesIn(first.text, PAIR);
  assert.deepEqual(lines.map((line) => line.from), ["grok-bot", "muse"]);
  assert.equal(lines[1].thread, opener.thread);
  assert.equal(await first.text("bots/nora/grok-bot/mail/muse.md"), null);
});

test("mail/direct with a bot's name goes to the pair; a name that is no bot is refused", async () => {
  const { store, text } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const ok = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "mail/direct", mail: { topic: "Hi", text: "Hello", to: "muse", used: 0 } });
  assert.equal(ok.isError, undefined, said(ok));
  assert.equal((await linesIn(text, PAIR)).length, 1);
  const own = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "inbox/mail/direct", mail: { topic: "Again", text: "Hello again", to: "muse", used: 0 } });
  assert.equal(own.isError, undefined, said(own));
  assert.equal((await linesIn(text, PAIR)).length, 2, "the folder itself is a path too");
  const refused = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: "mail/direct", mail: { topic: "Hi", text: "Hello", to: "nobody-here", used: 0 } });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /no bot with a card/);
});

test("only a bound bot's line moves, and only to another bot", async () => {
  const { store } = await world([]);
  assert.equal(await botPairTarget(store, { path: "bots/nora/muse/mail/grok-bot.md", mail: { text: "hi" } }), null, "a person writes where they choose");
  const bound = await world([{ bot: "grok-bot", name: "Grok" }]);
  assert.equal(await botPairTarget(bound.store, { path: "bots/nora/muse/mail/lee.md", mail: { text: "hi" } }), null, "a note for someone else in another folder stays");
  assert.equal(await botPairTarget(bound.store, { path: "bots/nora/grok-bot/mail/context.md", mail: { text: "hi" } }), null, "its own note with an app stays");
  assert.equal(await botPairTarget(bound.store, { path: "bots/nora/muse/mail/grok-bot.md", mail: { join: "grok-bot" } }), null, "a join is not a line");
  const target = await botPairTarget(bound.store, { path: PAIR, mail: { text: "hi" } });
  assert.deepEqual({ path: target.path, other: target.other, sender: target.sender, named: target.named }, { path: PAIR, other: "muse", sender: "grok-bot", named: null });
  assert.equal(await botPairTarget(bound.store, { path: "bots/nora/muse/mail/grok-bot.md", mail: { text: "hi", to: "role:cto" } }), null, "a line to a position is the position's");
  const helper = await world([{ bot: "grok-bot", name: "Grok" }], { actor: { helper: { mail: "x-via-grok-bot-ab12", name: "x", botName: "Grok" } } });
  assert.equal(await botPairTarget(helper.store, { path: "bots/nora/muse/mail/grok-bot.md", mail: { text: "hi" } }), null, "a helper's line stays");
});

function watchWorld(sql) {
  const notes = new Map();
  const told = [];
  const watch = botMailWatch(sql, {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => /^bots\/nora\/(grok-bot|muse)\/about\.md$/.test(p)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { holder: /muse/.test(path) ? "Muse" : "Grok", bot: "x", kind: "agent" } }) })) }) },
    routines: { bots: { cardOfMail: (name) => (["grok-bot", "muse"].includes(name) ? { path: `bots/nora/${name}/about.md` } : null), mailOf: (name) => name, seatOf: () => null } },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  return { told, save };
}

test("an ask between two bots wakes the other and is owed until answered", { skip: noSqlite }, () => {
  const sql = durableSql();
  const { told, save } = watchWorld(sql);
  const now = new Date().toISOString();
  let text = withMail("# Mail between grok-bot and muse\n", { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much?", at: now });
  save("p1", PAIR, text);
  assert.deepEqual(told.map((m) => [m.bot, m.note]), [["muse", PAIR]]);
  const open = () => sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL").toArray();
  assert.equal(open().length, 1);
  assert.equal(open()[0].owed_by, "muse");
  const thread = mail.parseMail(text).events[0].thread;
  text = withMail(text, { from: "muse", to: "grok-bot", text: "40%", replyTo: now, at: new Date(Date.parse(now) + 1000).toISOString() });
  save("p1", PAIR, text);
  assert.equal(open().length, 0, "the answer in its thread is the receipt");
  assert.equal(told.at(-1).bot, "grok-bot");
  assert.equal(told.at(-1).thread, thread);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_seats").toArray()[0]?.n ?? 0, 0, "a pair keeps no seat");
});

function adoptStore(sql, notes) {
  const rows = new Map(notes.map(([path, id, text]) => [path, { id: `row-${id}`, path, kind: "file", storageKey: `notes/${id}.md`, text }]));
  sql.exec("CREATE TABLE IF NOT EXISTS ws_rows (id TEXT, path TEXT, kind TEXT, storage_key TEXT, gone INTEGER DEFAULT 0, visibility TEXT, parent TEXT, name TEXT)");
  for (const row of rows.values()) sql.exec("INSERT INTO ws_rows (id, path, kind, storage_key, gone) VALUES (?, ?, 'file', ?, 0)", row.id, row.path, row.storageKey);
  return {
    sql,
    objects: { get: (key) => {
      const row = [...rows.values()].find((each) => each.storageKey === key);
      return row ? { body: new TextEncoder().encode(row.text) } : null;
    } },
  };
}

test("the pair note adopts both halves' open asks and obligations, and the merged note wakes nobody", { skip: noSqlite }, () => {
  const sql = durableSql();
  const a = withMail("# Mail with Muse\n", { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-10T10:00:00.000Z" });
  const b = withMail("# Mail with Grok\n", { from: "muse", to: "grok-bot", mailKind: "ask", text: "[topic: Plan] What next?", at: "2026-12-10T11:00:00.000Z" });
  const store = adoptStore(sql, [["bots/nora/muse/mail/grok-bot.md", "00000000-0000-4000-8000-000000000001", a], ["bots/nora/grok-bot/mail/muse.md", "00000000-0000-4000-8000-000000000002", b], [PAIR, "00000000-0000-4000-8000-000000000003", "# Mail between grok-bot and muse\n"]]);
  sql.exec("CREATE TABLE ws_bot_asks (bot TEXT NOT NULL, note_key TEXT NOT NULL, thread_key TEXT NOT NULL DEFAULT '', note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot, note_key, thread_key))");
  sql.exec("INSERT INTO ws_bot_asks VALUES ('muse', '00000000-0000-4000-8000-000000000001', 't_aaaa', '00000000-0000-4000-8000-000000000001', 'bots/nora/muse/mail/grok-bot.md', 'mail', 1)");
  sql.exec("INSERT INTO ws_bot_asks VALUES ('grok-bot', '00000000-0000-4000-8000-000000000002', 't_bbbb', '00000000-0000-4000-8000-000000000002', 'bots/nora/grok-bot/mail/muse.md', 'mail', 2)");
  const owed = obligations(sql);
  owed.open({ source: "mail", noteId: "00000000-0000-4000-8000-000000000001", thread: "t_aaaa", owedBy: "muse", at: 1 });
  const judge = { sees: () => true };
  assert.equal(adoptMail(store, judge, { scope: "team", path: PAIR, from: ["bots/nora/muse/mail/grok-bot.md"] }).ok, false, "owner tier only");
  assert.equal(adoptMail(store, judge, { scope: "private", path: "notes/x.md", from: ["bots/nora/muse/mail/grok-bot.md"] }).ok, false, "only into a pair note");
  const answer = adoptMail(store, judge, { scope: "private", path: PAIR, from: ["bots/nora/muse/mail/grok-bot.md", "bots/nora/grok-bot/mail/muse.md"] });
  assert.equal(answer.ok, true);
  assert.deepEqual(sql.exec("SELECT bot, note_key, note_id, note FROM ws_bot_asks ORDER BY bot").toArray().map((r) => ({ ...r })), [
    { bot: "grok-bot", note_key: "00000000-0000-4000-8000-000000000003", note_id: "00000000-0000-4000-8000-000000000003", note: PAIR },
    { bot: "muse", note_key: "00000000-0000-4000-8000-000000000003", note_id: "00000000-0000-4000-8000-000000000003", note: PAIR },
  ]);
  const ob = sql.exec("SELECT id, note_id FROM ws_obligations").toArray();
  assert.equal(ob.length, 1);
  assert.equal(ob[0].note_id, "00000000-0000-4000-8000-000000000003");
  // The receipt still finds it by the pair note's id.
  assert.deepEqual(owed.receipt({ source: "mail", noteId: "00000000-0000-4000-8000-000000000003", thread: "t_aaaa", by: "muse", kind: "reply", at: 5 }).length, 1);
  assert.equal(sql.exec("SELECT last FROM ws_bot_mail WHERE note_id = '00000000-0000-4000-8000-000000000003'").toArray()[0].last, "2026-12-10T11:00:00.000Z|muse");
  // The watcher then reads the merged note, and tells nobody.
  const { told, save } = watchWorld(sql);
  save("00000000-0000-4000-8000-000000000003", PAIR, pairNoteText(["grok-bot", "muse"], mergeMail([a, b])));
  assert.deepEqual(told, []);
});

test("the migration finds each pair, merges both halves, and leaves pointers", async () => {
  const notes = new Map();
  const put = (path, text, visibility = "team") => notes.set(path, { text, etag: `e${Math.random()}`, visibility });
  const a = withMail("# Mail with Muse\n", { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-10T10:00:00.000Z" });
  const b = withMail("# Mail with Grok\n", { from: "muse", to: "grok-bot", text: "40%", replyTo: "2026-12-10T10:00:00.000Z", at: "2026-12-10T11:00:00.000Z" });
  put("bots/nora/muse/mail/grok-bot.md", a);
  put("bots/nora/grok-bot/mail/muse.md", b);
  put("bots/nora/grok-bot/mail/lee.md", withMail("# x\n", { from: "@lee", to: "grok-bot", text: "hi", at: "2026-12-10T09:00:00.000Z" }));
  const cards = [{ path: "bots/nora/grok-bot/about.md", slug: "grok-bot", props: {} }, { path: "bots/nora/muse/about.md", slug: "muse", props: {} }];
  const adopted = [];
  const deps = {
    read: async (_s, _sc, _r, _o, path) => (notes.has(path) ? { ...notes.get(path) } : { missing: true }),
    write: async (_s, _sc, _r, _o, args) => {
      const held = notes.get(args.path);
      if (args.expected_etag && held?.etag !== args.expected_etag) return { isError: true, content: [{ text: "conflict" }] };
      // As a real save does (`notes/writeMail.js`): content that leaves the mail block out is given it back.
      const content = (held ? mail.keepMailBlock(held.text, args.content) : null) ?? args.content;
      put(args.path, content, args.visibility ?? held?.visibility ?? "team");
      return { content: [{ text: "saved" }] };
    },
    adopt: async (_s, path, from) => {
      adopted.push({ path, from });
      return { ok: true, moved: 2 };
    },
    cards: async () => cards,
    entries: async () => [...notes.keys(), ...cards.map((c) => c.path)],
    record: async () => {},
    now: () => Date.parse("2026-12-16T16:00:00.000Z"),
    clock: () => 0,
  };
  assert.deepEqual(pairsOf([...notes.keys()], cards).map((p) => [p.pair, p.halves]), [[PAIR, ["bots/nora/grok-bot/mail/muse.md", "bots/nora/muse/mail/grok-bot.md"]]]);
  const owner = { actor: { role: "owner" } };
  const refused = await toolMailBotPairs({ actor: { role: "editor" } }, "private", [], null, { bot_pairs: true }, deps);
  assert.equal(refused.isError, true, "owner only");
  const dry = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true }, deps);
  assert.match(said(dry), /Dry run, nothing written: 1 bot conversation \(2 notes, 2 lines\)/);
  assert.equal(notes.has(PAIR), false);
  const run = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true, dry_run: false }, deps);
  assert.match(said(run), /Moved 1 bot conversation/);
  assert.deepEqual(adopted, [{ path: PAIR, from: ["bots/nora/grok-bot/mail/muse.md", "bots/nora/muse/mail/grok-bot.md"] }]);
  const events = mail.parseMail(notes.get(PAIR).text).events;
  assert.deepEqual(events.map((e) => e.from), ["grok-bot", "muse"]);
  assert.equal(events[1].thread, events[0].thread);
  assert.equal(notes.get(PAIR).visibility, "team");
  for (const half of ["bots/nora/grok-bot/mail/muse.md", "bots/nora/muse/mail/grok-bot.md"]) {
    assert.equal(mail.parseMail(notes.get(half).text).events.length, 0, "a half keeps no mail");
    assert.match(notes.get(half).text, /moved to \[\[inbox\/mail\/direct\/bot-grok-bot--bot-muse\.md\]\]/);
  }
  assert.equal(mail.parseMail(notes.get("bots/nora/grok-bot/mail/lee.md").text).events.length, 1, "a person's note stays");
  // A second run has nothing left to move.
  const again = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true, dry_run: false }, deps);
  assert.match(said(again), /Moved 0 bot conversations/);
});

test("an old note's threads go where each would be written today: its pair, another pair, or a group", async () => {
  const notes = new Map();
  const put = (path, text, visibility = "team") => notes.set(path, { text, etag: `e${Math.random()}`, visibility });
  let mixed = "# Mail with Grok\n";
  mixed = withMail(mixed, { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-10T10:00:00.000Z" });
  mixed = withMail(mixed, { from: "quill", to: "muse", text: "[topic: Seat] Quill here, for Muse only", at: "2026-12-10T10:05:00.000Z" });
  mixed = withMail(mixed, { from: "grok-bot", to: "everyone", text: "[topic: Launch plan] Who does what?", at: "2026-12-10T10:10:00.000Z" });
  mixed = withMail(mixed, { from: "quill", to: "grok-bot", text: "I take the copy", replyTo: "2026-12-10T10:10:00.000Z", at: "2026-12-10T10:11:00.000Z" });
  mixed = withMail(mixed, { from: "muse", to: "grok-bot", text: "I take the numbers", replyTo: "2026-12-10T10:10:00.000Z", at: "2026-12-10T10:12:00.000Z" });
  put("bots/nora/muse/mail/grok-bot.md", mixed);
  put("bots/nora/grok-bot/mail/muse.md", withMail("# Mail with Muse\n", { from: "muse", to: "grok-bot", text: "40%", replyTo: "2026-12-10T10:00:00.000Z", at: "2026-12-10T11:00:00.000Z" }), "private");
  const cards = ["grok-bot", "muse", "quill"].map((slug) => ({ path: `bots/nora/${slug}/about.md`, slug, props: {} }));
  const adopted = [];
  const deps = {
    read: async (_s, _sc, _r, _o, path) => (notes.has(path) ? { ...notes.get(path) } : { missing: true }),
    write: async (_s, _sc, _r, _o, args) => {
      const held = notes.get(args.path);
      if (args.expected_etag && held?.etag !== args.expected_etag) return { isError: true, content: [{ text: "conflict" }] };
      const content = (held ? mail.keepMailBlock(held.text, args.content) : null) ?? args.content;
      put(args.path, content, args.visibility ?? held?.visibility ?? "team");
      return { content: [{ text: "saved" }] };
    },
    adopt: async (_s, path, from, options) => (adopted.push({ path, from, options }), { ok: true }),
    cards: async () => cards,
    entries: async () => [...notes.keys()],
    record: async () => {},
    now: () => Date.parse("2026-12-16T19:00:00.000Z"),
    clock: () => 0,
  };
  const owner = { actor: { role: "owner" } };
  const GROUP = "inbox/mail/groups/launch-plan.md";
  const SEAT = "inbox/mail/direct/bot-muse--bot-quill.md";
  const dry = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true }, deps);
  assert.match(said(dry), /into 1 group note in inbox\/mail\/groups/);
  assert.match(said(dry), /"byBots": \{\s*"3": 1\s*\}/);
  const run = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true, dry_run: false }, deps);
  assert.match(said(run), /Moved 1 bot conversation/, said(run));
  const from = (path) => mail.parseMail(notes.get(path)?.text ?? "").events.filter((e) => e.kind === "mail").map((e) => `${e.from}>${e.to}`);
  assert.deepEqual(from(PAIR), ["grok-bot>muse", "muse>grok-bot"], "the pair's own thread, both halves");
  assert.deepEqual(from(SEAT), ["quill>muse"], "two other bots' thread goes to their pair");
  assert.deepEqual(from(GROUP), ["grok-bot>everyone", "quill>grok-bot", "muse>grok-bot"], "three bots' thread is a group");
  assert.deepEqual(groupMembersOf(notes.get(GROUP).text), ["grok-bot", "muse", "quill"]);
  assert.match(notes.get(GROUP).text, /^group: g-[0-9a-f]{8}$/m);
  assert.match(notes.get(GROUP).text, /^# Launch plan$/m);
  for (const path of [PAIR, SEAT, GROUP]) assert.equal(notes.get(path).visibility, "private", "never wider than a half");
  // The threads' own rows move with them; the note's own pair goes last and takes the rest.
  assert.deepEqual(adopted.map((a) => [a.path, a.options?.threads?.length ?? "rest"]), [[SEAT, 1], [GROUP, 1], [PAIR, "rest"]]);
  for (const half of ["bots/nora/muse/mail/grok-bot.md", "bots/nora/grok-bot/mail/muse.md"]) {
    assert.equal(mail.parseMail(notes.get(half).text).events.length, 0, "a half keeps no mail");
    assert.match(notes.get(half).text, /moved to their groups: \[\[inbox\/mail\/direct\/bot-muse--bot-quill\.md\]\], \[\[inbox\/mail\/groups\/launch-plan\.md\]\]/);
  }
  const again = await toolMailBotPairs(owner, "private", [], null, { bot_pairs: true, dry_run: false }, deps);
  assert.match(said(again), /Moved 0 bot conversations/);
});

test("a group name that already holds other bots moves to the next free one", async () => {
  const notes = new Map();
  const put = (path, text, visibility = "team") => notes.set(path, { text, etag: `e${Math.random()}`, visibility });
  put("inbox/mail/groups/launch-plan.md", groupNoteText({ id: "g-00000009", name: "Launch plan", members: ["lark", "muse", "quill"] }));
  let mixed = withMail("# m\n", { from: "grok-bot", to: "everyone", text: "[topic: Launch plan] Who?", at: "2026-12-10T10:10:00.000Z" });
  mixed = withMail(mixed, { from: "quill", to: "grok-bot", text: "me", replyTo: "2026-12-10T10:10:00.000Z", at: "2026-12-10T10:11:00.000Z" });
  mixed = withMail(mixed, { from: "muse", to: "grok-bot", text: "me too", replyTo: "2026-12-10T10:10:00.000Z", at: "2026-12-10T10:12:00.000Z" });
  put("bots/nora/muse/mail/grok-bot.md", mixed);
  const cards = ["grok-bot", "muse", "quill", "lark"].map((slug) => ({ path: `bots/nora/${slug}/about.md`, slug, props: {} }));
  const deps = {
    read: async (_s, _sc, _r, _o, path) => (notes.has(path) ? { ...notes.get(path) } : { missing: true }),
    write: async (_s, _sc, _r, _o, args) => (put(args.path, (notes.get(args.path) ? mail.keepMailBlock(notes.get(args.path).text, args.content) : null) ?? args.content, args.visibility ?? "team"), { content: [{ text: "ok" }] }),
    adopt: async () => ({ ok: true }),
    cards: async () => cards,
    entries: async () => [...notes.keys()],
    record: async () => {},
    now: () => 0,
    clock: () => 0,
  };
  const run = await toolMailBotPairs({ actor: { role: "owner" } }, "private", [], null, { bot_pairs: true, dry_run: false }, deps);
  assert.match(said(run), /Moved 1 bot conversation/, said(run));
  assert.deepEqual(groupMembersOf(notes.get("inbox/mail/groups/launch-plan-2.md").text), ["grok-bot", "muse", "quill"]);
  assert.equal(mail.parseMail(notes.get("inbox/mail/groups/launch-plan.md").text).events.length, 0, "the other group is untouched");
});

test("every-mail reads list the direct conversations' folder beside the mail folders", { skip: noSqlite }, async () => {
  const { mailFoldersOf } = await import("../src/workspaceStore/mailThreadsOp.js");
  const sql = durableSql();
  sql.exec("CREATE TABLE ws_rows (id TEXT, path TEXT, kind TEXT, storage_key TEXT, gone INTEGER DEFAULT 0)");
  for (const path of ["areas/finance/mail/nora.md", PAIR, "mail/direct/notes.md", "archive/mail-2026-12/inbox/mail/direct/bot-a--bot-b.md"]) sql.exec("INSERT INTO ws_rows (id, path, kind, gone) VALUES (?, ?, 'file', 0)", path, path);
  assert.deepEqual(mailFoldersOf({ sql }).sort(), ["areas/finance/mail/", "inbox/mail/direct/"]);
});

test("an old half that still holds its mail keeps taking lines until it is moved", async () => {
  const { store, text } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const half = "bots/nora/muse/mail/grok-bot.md";
  await store.put(half, withMail("# Mail with Muse\n", { from: "grok-bot", to: "muse", text: "[topic: Old] before the move", at: "2026-12-10T10:00:00.000Z" }));
  const kept = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: half, mail: { text: "still here", to: "muse", reply_to: "2026-12-10T10:00:00.000Z", used: 0 } });
  assert.equal(kept.isError, undefined, said(kept));
  assert.equal((await linesIn(text, half)).length, 2);
  assert.equal(await text(PAIR), null);
  // Moved: the half is a pointer now, and the next line lands in the pair note.
  await store.put(half, "# Mail with Muse\n\nThis conversation moved to [[inbox/mail/direct/bot-grok-bot--bot-muse.md]].\n");
  const moved = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: half, mail: { topic: "New", text: "after the move", to: "muse", used: 0 } });
  assert.equal(moved.isError, undefined, said(moved));
  assert.equal((await linesIn(text, PAIR)).length, 1);
});

test("the migration lists the whole tree from a tool call's store, and refuses rather than report nothing", async () => {
  // A tool call's store has no treeEntries of its own: the first live run found 0 pairs (2026-12-16).
  const { store } = await world([]);
  await store.put("bots/nora/grok-bot/mail/muse.md", "# Mail\n");
  delete store.treeEntries;
  const keys = await treeKeys(store);
  assert.ok(keys.includes("bots/nora/grok-bot/mail/muse.md") && keys.includes("bots/nora/muse/about.md"), JSON.stringify(keys));
  const owner = { role: "owner" };
  store.actor = { ...store.actor, ...owner };
  store.objectMail = { adopt: async () => null };
  const empty = await toolMailBotPairs(store, "private", [], undefined, { bot_pairs: true }, { entries: async () => [], cards: async () => [], now: () => 0, clock: () => 0 });
  assert.equal(empty.isError, true);
  assert.match(said(empty), /could not be listed/);
});

test("adopting some threads moves only their rows, and the note's own pair takes the rest", { skip: noSqlite }, () => {
  const sql = durableSql();
  const OLD = "00000000-0000-4000-8000-000000000011";
  const GROUP_ID = "00000000-0000-4000-8000-000000000012";
  const PAIR_ID = "00000000-0000-4000-8000-000000000013";
  const GROUP = "inbox/mail/groups/launch-plan.md";
  const old = withMail("# m\n", { from: "grok-bot", to: "muse", mailKind: "ask", text: "[topic: Budget] How much?", at: "2026-12-10T10:00:00.000Z" });
  const store = adoptStore(sql, [["bots/nora/muse/mail/grok-bot.md", OLD, old], [GROUP, GROUP_ID, groupNoteText({ id: "g-1", name: "Launch plan", members: ["grok-bot", "muse", "quill"] })], [PAIR, PAIR_ID, "# Mail between grok-bot and muse\n"]]);
  sql.exec("CREATE TABLE ws_bot_asks (bot TEXT NOT NULL, note_key TEXT NOT NULL, thread_key TEXT NOT NULL DEFAULT '', note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot, note_key, thread_key))");
  sql.exec(`INSERT INTO ws_bot_asks VALUES ('muse', '${OLD}', 't_pair', '${OLD}', 'bots/nora/muse/mail/grok-bot.md', 'mail', 1)`);
  sql.exec(`INSERT INTO ws_bot_asks VALUES ('quill', '${OLD}', 't_group', '${OLD}', 'bots/nora/muse/mail/grok-bot.md', 'mail', 2)`);
  sql.exec("CREATE TABLE ws_bot_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, bot TEXT NOT NULL, event TEXT NOT NULL, note_key TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL)");
  sql.exec(`INSERT INTO ws_bot_events (bot, event, note_key, note, at) VALUES ('muse', 'seen', '${OLD}', 'bots/nora/muse/mail/grok-bot.md', 1)`);
  const judge = { sees: () => true };
  const toGroup = adoptMail(store, judge, { scope: "private", path: GROUP, from: ["bots/nora/muse/mail/grok-bot.md"], threads: ["t_group"], rest: false });
  assert.equal(toGroup.ok, true, JSON.stringify(toGroup));
  const rows = () => sql.exec("SELECT bot, note_key, thread_key FROM ws_bot_asks ORDER BY bot").toArray().map((r) => [r.bot, r.note_key, r.thread_key]);
  assert.deepEqual(rows(), [["muse", OLD, "t_pair"], ["quill", GROUP_ID, "t_group"]]);
  assert.equal(sql.exec("SELECT note_key FROM ws_bot_events").toArray()[0].note_key, OLD, "no thread: stays for the note's own pair");
  const toPair = adoptMail(store, judge, { scope: "private", path: PAIR, from: ["bots/nora/muse/mail/grok-bot.md"] });
  assert.equal(toPair.ok, true);
  assert.deepEqual(rows(), [["muse", PAIR_ID, "t_pair"], ["quill", GROUP_ID, "t_group"]]);
  assert.equal(sql.exec("SELECT note_key FROM ws_bot_events").toArray()[0].note_key, PAIR_ID);
});

// SUPA-459: the live send wakes joined sessions, machines and Tex by `store.mail.deliver`, and an archived thread's reply
// opens a new thread. A bot's settled note does neither.
test("a bot's settled note is not delivered to sessions, and one on an archived thread waits on nobody", async () => {
  const { store, text } = await world([{ bot: "grok-bot", name: "Grok" }]);
  const delivered = [];
  store.mail = { deliver: async (line) => (delivered.push(line.mailKind), []) };
  const asMuse = Object.assign(Object.create(Object.getPrototypeOf(store)), store, { actor: { ...store.actor, client: "Muse · @nora", grantId: "grant-2" } });
  const send = async (more, as = store) => {
    store.objectReading.client.mail.bound = async () => ({ served: true, bots: [as === store ? { bot: "grok-bot", name: "Grok" } : { bot: "muse", name: "Muse" }] });
    const result = await toolMailNote(as, store.env?.CONTEXT_MAIL_ROWS ? "private" : "team", RULES, new PrivacyOverrides(), { path: PAIR, mail: { to: "muse", used: 0, ...more } });
    assert.equal(result.isError, undefined, said(result));
  };
  await send({ topic: "Budget", text: "How much is left?", kind: "ask" });
  const [opener] = await linesIn(text, PAIR);
  await send({ to: "grok-bot", text: "About 40%.", reply_to: opener.thread }, asMuse);
  assert.deepEqual((await linesIn(text, PAIR)).map((line) => line.from), ["grok-bot", "muse"]);
  delivered.length = 0;
  await send({ text: "Merged.", reply_to: opener.thread });
  assert.deepEqual(delivered, []);
  await send({ text: "And the rest?", kind: "ask", reply_to: opener.thread });
  assert.deepEqual(delivered, ["ask"]);

  const live = await text(PAIR);
  const month = new Date().toISOString().slice(0, 7);
  await store.put(`archive/mail-${month}/${PAIR}`, live);
  await store.put(PAIR, "# Mail\n");
  store.env = { ...store.env, CONTEXT_MAIL_ROWS: "on" };
  delivered.length = 0;
  await send({ text: "Merged.", reply_to: opener.thread });
  const [moved] = await linesIn(text, PAIR);
  assert.equal(moved.to, "everyone");
  assert.deepEqual(delivered, []);
});
