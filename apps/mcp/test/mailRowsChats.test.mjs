// What Agent Mail's list of chats says of mail shaped like a real workspace's (`src/workspaceStore/mailRows/chats.js`,
// SUPA-292): notes a dozen names wrote in, bots writing to bots, hundreds of closed threads, old mail with no subject,
// apps and one-off helpers beside bots with cards. Rows made by the writer from notes. Made-up mail only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `section` asking any party rather than the only one → "a group is nobody's direct report" fails.
//  2. The app filter dropped from `withOf` → "apps and helpers are marked" fails.
//  3. `callsReader` answering no → "a group comes to Inbox only while" fails.
//  4. `callsReader` answering yes → the same case fails.
//  5. `judge.sees` dropped from `cardName` → "attack: a card the reader may not see" fails.
//  6. `readGone` leaving `gone` null → "rows from before" fails.
//  7. The leavers not told apart in `withOf` → "whoever left is dropped" fails.
//  8. `sameChats` `of` answering the row's own key → "one bot is one row" and "two bots are one row" fail.
//  9. The app filter dropped from `whoMatches` → "New message offers" fails.
// 10. `idOf` leaving `bot-<name>` as it is → the same case fails.
// 14. `isBetweenTwo` answering false → "a bot with no position" fails.
// 15. `commenterOf` answering null, and `noteTitle` left out of `aboutOf` → "an ask from a page" fails for each.
// 20. each chat given the first one's threads → "several chats' threads" fails; `found: false` told only for a missing chat, by
//     not filtering its notes → "attack: a hidden chat among several" fails; `MAX_CHATS` unchecked → "refused" fails.
// 26. the `withLooks` call dropped from `readAsks`, or given only `answer.you` → "each ask says" fails.
// 27. the `lost` line dropped → "an ask whose line left" fails; `whole` answering true always → "rows still being filled" fails.
// 16. `openWaits` answering [] → "every thread that waits" fails; the position left out of `asked` → "an ask with an obligation" fails;
//     `closes_at` not asked about, for an obligation and for a wait → "a wait that ended" fails for each;
//     `ctx.sees` dropped from `openWaits` → "attack: a hidden thread" fails.
// 11. `ctx.sees` dropped from `chatNotes` → "attack: a hidden note" fails.
// 12. `headOf` left out of a search hit, and of an ask → "a hit, an ask and an open thread" fails for each.
// 13. `listedAs` answering `reader.idOf(side)` → "a reader who can't open the positions" fails.
// 17. `otherPeople` answering [] → "everyone who reports to the reader is listed" fails.
// 18. `judge.sees` dropped from `isShown` → the same case fails.
// 19. `seat.handle` left out of `describe` → the same case fails.
// 28. `UNREAD_MOST` rows not limited, or `ctx.sees` dropped from the count → "more threads than" and "a chat is unread" fail.
// 30. the `OPEN` range dropped from the count → "closed threads are never counted" fails.
// 29. `seatOfBot` answering null for a bot with two seats → "a bot that takes a second position" fails.
// 31. `isWith` answering true → "a bot with two of the positions" fails; the holders left out of `otherPeople` → the same case fails.
import { noteTextIn } from "../src/apps/objectHost.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedSeats } from "./orgSeats.mjs";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { appDb } from "../src/apps/objectDb.js";
import { assigneeRoutesWatch } from "../src/projects/objectRules.js";
import { docAsksWatch } from "../src/workspaceStore/docAsks.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { keepOwnSteps, keepRequests } from "../src/projects/objectRules.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { serveAsksLeave } from "../src/workspaceStore/asks/looks.js";
import { askCounts, serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";

const ME = "acct-reader-01";
const PERSON = { userId: ME, handles: ["@ada"] };
const seat = (id, kind, actor, parent, title) => ({ id, kind, actor, parent, title, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "human", ME, null, "Lead"), seat("pos-2", "bot", "planner", "pos-1", "Head of plans"), seat("pos-3", "bot", "bug-basher", "pos-2", "Bugs")];
const card = (slug, holder) => ({ path: `bots/ada/${slug}/about.md`, folder: `bots/ada/${slug}`, slug, ownerFolder: "ada", props: { bot: slug, holder } });
const BOTS = ["planner", "bug-basher", "scribe", "courier", "gardener", "tester", "archivist", "painter"];
const CARDS = [card("planner", "Planner"), card("bug-basher", "Bug Basher"), ...BOTS.slice(2).map((name) => card(name, name[0].toUpperCase() + name.slice(1)))];
/** A note's id by its place, shaped as real ones are: only those hold facts. */
const idOf = (n) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const everything = { sees: () => true };
/** The fixture's now is Dec 21, 09:00 UTC: mail of day 1 is long closed, and of day 20 after 09:00 is open. */
const OLD = 1;

async function office(notes, seats = SEATS) {
  const space = workspace();
  seedSeats(space.sql, seats);
  let n = 0;
  for (const [path, text] of Object.entries(notes)) await space.make(idOf((n += 1)), path, text);
  const side = workspaceMailRows(space.sql, { CONTEXT_MAIL_ROWS: "on" }, { rows: space.rows, objects: space.objects, transact: space.transact });
  const store = { sql: space.sql, rows: space.rows, objects: space.objects, mailRows: side, facts: workspaceFacts(space.sql, space.objects), areaRoutines: { bots: { cards: () => CARDS } } };
  const ask = (fields, { who = PERSON, judge = everything } = {}) => serveMailRowAsk(store, { ...who, ...fields }, judge, { now: space.clock.now });
  /** Every chat with mail in it; a report there is none with yet is its own case, below. */
  const list = (view, options) => {
    const chats = [];
    for (let next; next !== null; ) {
      const answer = ask({ ask: "chats", view, ...(next === undefined ? {} : { next }) }, options);
      chats.push(...answer.chats.filter((chat) => chat.last_at !== null));
      next = answer.next;
    }
    return chats;
  };
  return { space, store, side, ask, list };
}
const ids = (chat) => chat.with.map((each) => each.id);

/** A note everyone wrote in long ago, ada and two apps among them, with `more` added. */
const crowd = (more = []) =>
  note([...BOTS.map((name, n) => line(at(n, OLD), name, "everyone", `[topic: Round ${n}] Hello from ${name}.`)), line(at(20, OLD), "@ada", "planner", "[topic: Hi] Hi all.", { kind: "ask" }), line(at(21, OLD), "claude", "everyone", "Filed."), line(at(22, OLD), "sweeper-via-planner", "everyone", "Swept."), ...more]);

test("a group is nobody's direct report, and one bot that is one stays under directs", async () => {
  const w = await office({
    "projects/fair/mail.md": crowd([line(at(1), "planner", "role:pos-1", "[topic: Stalls] Which one?", { kind: "ask" })]),
    "bots/ada/planner/mail/desk.md": note([line(at(2), "planner", "role:pos-1", "[topic: Desk] Done."), line(at(3), "claude", "planner", "Noted.")]),
    "bots/ada/scribe/mail/desk.md": note([line(at(2), "scribe", "role:pos-1", "[topic: Ink] Out of ink.")]),
    "inbox/mail/direct/pos-1--pos-2.md": note([line(at(4), "planner", "role:pos-1", "[topic: Week] Ready?", { kind: "ask" })]),
  });
  const inbox = w.list("inbox");
  const section = Object.fromEntries(inbox.map((chat) => [w.space.rows.byNoteId(chat.chat)?.path ?? chat.chat, chat.section]));
  assert.deepEqual(section, { "projects/fair/mail.md": "others", "bots/ada/planner/mail/desk.md": "directs", "bots/ada/scribe/mail/desk.md": "others", "pos-1--pos-2": "directs" });
});

test("apps and helpers are marked, counted as nobody and listed last", async () => {
  const w = await office({ "bots/ada/scribe/mail/desk.md": note([line(at(1), "scribe", "role:pos-1", "[topic: Ink] Out of ink."), ...["claude", "chatgpt", "staging-via-scribe", "red-box-runner"].map((app, n) => line(at(2 + n), app, "everyone", "Looking."))]) });
  const [chat] = w.list("inbox");
  assert.deepEqual(chat.with.map((each) => [each.id, each.kind]), [["scribe", "bot"], ["chatgpt", "app"], ["claude", "app"], ["red-box-runner", "app"], ["staging-via-scribe", "app"]]);
});

test("a group comes to Inbox only while something open in it is the reader's to answer", async () => {
  const open = (text, to = "role:pos-1") => [line(at(1), "planner", to, text, { kind: "ask" })];
  const w = await office({
    "projects/a/mail.md": crowd(),
    "projects/b/mail.md": crowd(open("[topic: Yours] Which one?")),
    "projects/c/mail.md": crowd([...open("[topic: Theirs] Which one?", "scribe"), line(at(2), "scribe", "planner", "This one.", { re: at(1) })]),
    "projects/d/mail.md": crowd(open("[topic: Seats] [also: role:pos-1] Which one?", "role:pos-3")),
    "projects/e/mail.md": crowd([...open("[topic: Answered] Which one?"), line(at(2), "@ada", "planner", "The red one.", { re: at(1) })]),
    "projects/f/mail.md": crowd([...open("[topic: Closed] Which one?"), line(at(2), "planner", "everyone", "Found it.", { re: at(1), kind: "close" })]),
    "projects/g/mail.md": crowd([line(at(1), "scribe", "everyone", "[topic: Minutes] Filed.")]),
  });
  const paths = (view) => w.list(view).map((chat) => w.space.rows.byNoteId(chat.chat).path[9]).sort();
  assert.deepEqual(paths("inbox"), ["b", "d", "e"]);
  assert.deepEqual(paths("team"), ["a", "c", "f", "g"], "each chat is in one view");
});

test("two bots' own chat is Team's, even where the reader once wrote in it", async () => {
  const w = await office({ "inbox/mail/direct/pos-2--pos-3.md": note([line(at(1), "planner", "role:pos-3", "[topic: Fix] Please fix.", { kind: "ask" }), line(at(2), "@ada", "planner", "Good."), line(at(3), "claude", "everyone", "Done.")]) });
  assert.deepEqual(w.list("inbox"), []);
  const [chat] = w.list("team");
  assert.deepEqual(chat.with.map(({ id, name, seat: title, kind }) => [id, name, title, kind]), [["pos-2", "Planner", "Head of plans", "bot"], ["pos-3", "Bug Basher", "Bugs", "bot"]]);
  assert.equal(chat.title, null, "a pair is called by its sides");
});

test("a note is called by its title, its heading or its file, on the list and on the open thread", async () => {
  const mail = "```mail\n" + line(at(1), "scribe", "role:pos-1", "[topic: Ink] Out of ink.") + "\n```\n";
  const w = await office({
    "a/one.md": `---\ntitle: The fair\n---\n# Something else\n\n${mail}`,
    "a/two.md": `# Paint plan\n\n${mail}`,
    "a/old-shed-list.md": `Tools and paint.\n\n${mail}`,
  });
  assert.deepEqual(w.list("inbox").map((chat) => chat.title).sort(), ["Old Shed List", "Paint plan", "The fair"]);
  const thread = w.space.threads(idOf(2))[0].id;
  assert.equal(w.ask({ ask: "thread", thread }).thread.title, "Paint plan");
});

test("whoever left is dropped, and where everyone left they are still who it was with", async () => {
  const left = (name, minute) => `- ${at(minute)} ${name} (Codex) left`;
  const group = [line(at(1), "scribe", "role:pos-1", "[topic: Ink] Out of ink."), line(at(2), "courier", "role:pos-1", "Me too.")];
  const w = await office({
    "a/one.md": note([...group, left("courier", 3)]),
    "a/two.md": note([...group, left("courier", 3), left("scribe", 4)]),
    "a/three.md": note([...group, left("courier", 3), line(at(5), "courier", "role:pos-1", "Back.")]),
  });
  const chats = w.list("inbox");
  const by = (id) => ids(chats.find((chat) => chat.chat === id));
  assert.deepEqual([by(idOf(1)), by(idOf(2)), by(idOf(3))], [["scribe"], ["courier", "scribe"], ["courier", "scribe"]]);
  assert.deepEqual(w.space.check(), []);
});

test("rows from before leaves were kept are read once for them on the alarm", async () => {
  const w = await office({ "a/one.md": note([line(at(1), "scribe", "role:pos-1", "[topic: Ink] Out."), line(at(2), "courier", "role:pos-1", "Me too."), `- ${at(3)} courier (Codex) left`]) });
  while (w.space.mail.wake() !== null) w.space.mail.run();
  w.space.sql.exec("UPDATE ws_mail_notes SET gone = NULL");
  assert.deepEqual(ids(w.list("inbox")[0]), ["courier", "scribe"], "nobody is said to have left on a guess");
  w.space.open();
  assert.notEqual(w.space.mail.wake(), null);
  w.space.mail.run();
  assert.equal(w.space.mail.wake(), null);
  assert.deepEqual(ids(w.list("inbox")[0]), ["scribe"]);
});

test("hundreds of closed threads and old mail with no subject: listed, counted and named without them", async () => {
  const lines = Array.from({ length: 240 }, (_, n) => line(at(n, OLD), n % 2 ? "scribe" : "@ada", n % 2 ? "role:pos-1" : "scribe", `Old words ${n}, no subject.`, { kind: "ask" }));
  const w = await office({ "a/one.md": note([...lines, line(at(5), "scribe", "role:pos-1", "[topic: Ink] Out of ink.")]) });
  const [chat] = w.list("inbox");
  assert.deepEqual([chat.waiting_on_you, chat.title, ids(chat)], [1, "Mail", ["scribe"]]);
  const threads = w.ask({ ask: "threads", chat: chat.chat });
  assert.deepEqual([threads.threads.map((thread) => thread.topic), threads.closed_count], [["Ink"], 240]);
  assert.match(w.ask({ ask: "threads", chat: chat.chat, closed: true }).threads[0].topic, /^Old words 239/);
});

test("attack: a card the reader may not see gives no name, and the cards that did are judged again", async () => {
  const w = await office({ "a/one.md": note([line(at(1), "bug-basher", "role:pos-1", "[topic: Bug] Found."), line(at(2), "scribe", "role:pos-1", "Same.")]) });
  const hidden = "bots/ada/scribe/about.md";
  const answer = w.ask({ ask: "chats", view: "team" }, { judge: { sees: (row) => row.path !== hidden } });
  const inbox = w.ask({ ask: "chats", view: "inbox" }, { judge: { sees: (row) => row.path !== hidden } });
  const said = JSON.stringify([answer, inbox]);
  assert.ok(said.includes("Bug Basher") && !said.includes("Scribe") && !said.includes(hidden));
  assert.equal(inbox.notes["bots/ada/bug-basher/about.md"], "bots/ada/bug-basher/about.md");
});

const OLD_NOTE = "bots/ada/planner/mail/ada.md";
const PAIR_NOTE = "inbox/mail/direct/pos-1--pos-2.md";
/** The reader and a bot of theirs in both places: the bot's own folder long ago, and the positions' note since. */
const twoPlaces = () => ({
  [PAIR_NOTE]: note([line(at(4), "planner", "role:pos-1", "[topic: Week] Ready?", { kind: "ask" })]),
  [OLD_NOTE]: note([line(at(1, OLD), "@ada", "planner", "No subject here."), line(at(2), "planner", "role:pos-1", "[topic: Old place] Still here?", { kind: "ask" })]),
});

test("one bot is one row, holding its mail from both places", async () => {
  const w = await office(twoPlaces());
  const inbox = w.list("inbox");
  assert.deepEqual(inbox.map((chat) => [chat.chat, ids(chat), chat.section, chat.title, chat.last_at]), [["pos-1--pos-2", ["pos-2"], "directs", null, Date.parse(at(4))]]);
  assert.deepEqual(w.list("team"), []);
  const open = w.ask({ ask: "threads", chat: "pos-1--pos-2" });
  assert.deepEqual([open.threads.map((thread) => thread.topic), open.closed_count], [["Week", "Old place"], 1]);
  assert.deepEqual(w.ask({ ask: "threads", chat: idOf(2) }).threads, open.threads, "the key it had before still opens it");
  const thread = w.ask({ ask: "thread", thread: open.threads[1].thread }).thread;
  assert.deepEqual([thread.chat, thread.note, thread.title], ["pos-1--pos-2", OLD_NOTE, null]);
  assert.deepEqual([...new Set(w.ask({ ask: "search", q: "still" }).hits.map((hit) => hit.chat))], ["pos-1--pos-2"]);
});

test("a chat is unread for a new line in either place, and read once both are", async () => {
  const w = await office(twoPlaces());
  const seen = (thread, minute) => w.side.seen?.mark?.(ME, thread, Date.parse(at(minute))) ?? w.space.sql.exec("INSERT OR REPLACE INTO ws_mail_seen (who, thread, seen_at) VALUES (?, ?, ?)", ME, thread, Date.parse(at(minute)));
  const unread = () => [w.list("inbox")[0].unread, w.list("inbox")[0].unread_count];
  seen("", 1);
  assert.deepEqual(unread(), [true, 2], "one in each place");
  seen(w.space.threads(idOf(1))[0].id, 5);
  assert.deepEqual(unread(), [true, 1], "the older place holds one");
  const hidden = w.list("inbox", { judge: { sees: (row) => row.path !== OLD_NOTE } })[0];
  assert.deepEqual([hidden.unread, hidden.unread_count], [false, 0], "attack: a note the reader may not see is not counted");
  seen("", 5);
  assert.deepEqual(unread(), [false, 0]);
  // Words moved to an archive copy the reader may not see are not told of, though the note they left is open to them.
  seen("", 1);
  w.space.sql.exec("DELETE FROM ws_mail_seen WHERE thread <> ''");
  w.space.sql.exec("UPDATE ws_mail_threads SET archived = ? WHERE note_id = ?", idOf(2), idOf(1));
  const moved = w.list("inbox", { judge: { sees: (row) => row.path !== OLD_NOTE } })[0];
  assert.deepEqual([moved.unread, moved.unread_count], [false, 0], "attack: an archive copy the reader may not see");
});

test("a thread the reader marked unread is unread in its chat, whoever wrote last and however long ago it was read", async () => {
  const w = await office(twoPlaces());
  const put = (thread) => w.space.sql.exec("INSERT INTO ws_mail_seen (who, thread, seen_at) VALUES (?, ?, ?)", ME, thread, Date.parse(at(50)));
  put("");
  assert.deepEqual([w.list("inbox")[0].unread, w.list("inbox")[0].unread_count], [false, 0]);
  const { id } = w.space.threads(idOf(1))[0];
  put(`unread:${id}`);
  assert.deepEqual([w.list("inbox")[0].unread, w.list("inbox")[0].unread_count], [true, 1]);
  const listed = w.ask({ ask: "threads", chat: "pos-1--pos-2" }).threads;
  assert.deepEqual(listed.filter((each) => each.unread).map((each) => each.thread), [id]);
});

test("more threads than are counted stop at a hundred", async () => {
  const lines = Array.from({ length: 130 }, (_, n) => line(at(n % 60), "planner", "role:pos-1", `[topic: Round ${n}] Hello ${n}.`));
  const w = await office({ [PAIR_NOTE]: note(lines) });
  w.space.sql.exec("INSERT INTO ws_mail_seen (who, thread, seen_at) VALUES (?, '', ?)", ME, 1);
  assert.equal(w.list("inbox")[0].unread_count, 100);
});

test("closed threads are never counted as unread, whether somebody closed them or a quiet day did", async () => {
  const ended = [line(at(1), "planner", "role:pos-1", "[topic: Ended] Which one?", { kind: "ask" }), line(at(2), "planner", "everyone", "Found it.", { re: at(1), kind: "close" })];
  const quiet = line(at(1, OLD), "planner", "everyone", "[topic: Quiet] Done.");
  const count = async (...lines) => {
    const w = await office({ [PAIR_NOTE]: note(lines) });
    w.space.sql.exec("INSERT INTO ws_mail_seen (who, thread, seen_at) VALUES (?, '', ?)", ME, 1);
    assert.equal(w.ask({ ask: "threads", chat: "pos-1--pos-2" }).closed_count, 2);
    const [chat] = w.list("inbox");
    return [chat.unread, chat.unread_count];
  };
  assert.deepEqual(await count(quiet, ...ended), [false, 0]);
  assert.deepEqual(await count(quiet, ...ended, line(at(3), "planner", "role:pos-1", "[topic: Week] Ready?")), [true, 1]);
});

test("a bot that takes a second position keeps its older mail in the chat it was in", async () => {
  const notes = { ...twoPlaces(), "inbox/mail/direct/bot-bug-basher--bot-planner.md": note([line(at(3), "planner", "bug-basher", "[topic: Names] Hello.")]) };
  const w = await office(notes, [...SEATS, seat("pos-9", "bot", "planner", "pos-3", "Night desk")]);
  assert.deepEqual(w.list("inbox").map((chat) => [chat.chat, chat.section, chat.unread_count]), [["pos-1--pos-2", "directs", 0]]);
  assert.deepEqual(w.ask({ ask: "threads", chat: "pos-1--pos-2" }).threads.map((thread) => thread.topic), ["Week", "Old place"]);
});

test("two bots are one row, whichever of their notes they wrote in, and a bot with no position keeps its own name", async () => {
  const said = (from, to, topic, minute) => note([line(at(minute), from, to, `[topic: ${topic}] Hello.`)]);
  const w = await office({
    "inbox/mail/direct/pos-2--pos-3.md": said("planner", "role:pos-3", "Seats", 4),
    "inbox/mail/direct/bot-bug-basher--bot-planner.md": said("planner", "bug-basher", "Names", 3),
    "bots/ada/planner/mail/bug-basher.md": said("bug-basher", "planner", "Folder", 2),
    "inbox/mail/direct/bot-planner--bot-scribe.md": said("planner", "scribe", "Ink", 1),
    "bots/ada/scribe/mail/planner.md": said("planner", "scribe", "Pens", 0),
  });
  const team = w.list("team");
  assert.deepEqual(team.map((chat) => [chat.chat, ids(chat)]), [["pos-2--pos-3", ["pos-2", "pos-3"]], ["bot-planner--bot-scribe", ["planner", "scribe"]]]);
  const topics = (chat) => w.ask({ ask: "threads", chat }).threads.map((thread) => thread.topic);
  assert.deepEqual([topics("pos-2--pos-3"), topics("bot-planner--bot-scribe")], [["Seats", "Names", "Folder"], ["Ink", "Pens"]]);
});

test("New message offers positions and bots with a card, and no raw id, app, helper or bot that is gone", async () => {
  const w = await office({
    "inbox/mail/direct/bot-courier--bot-scribe.md": note([line(at(1), "scribe", "everyone", "[topic: Ink] Out.")]),
    "projects/a/mail.md": note([line(at(1), "claude", "everyone", "[topic: Bye] Filed."), line(at(1, OLD), "sweeper-via-planner", "planner", "Swept."), line(at(2), "old-hand", "everyone", "[topic: Bye] Leaving."), `- ${at(3)} old-hand (Codex) left`]),
  });
  const found = (q) => w.ask({ ask: "search", q }).found.map((each) => each.id).sort();
  assert.deepEqual(found(""), ["courier", "pos-2", "pos-3", "scribe"]);
  assert.deepEqual([found("sweeper"), found("claude"), found("old-hand"), found("scri")], [[], [], [], ["scribe"]]);
});

test("attack: a hidden note adds nothing to the chat it belongs to, and does not open by its own key", async () => {
  const w = await office(twoPlaces());
  for (const [hidden, id, topics, closed] of [[OLD_NOTE, idOf(2), ["Week"], 0], [PAIR_NOTE, idOf(1), ["Old place"], 1]]) {
    const judge = { sees: (row) => row.path !== hidden };
    const [chat] = w.list("inbox", { judge });
    assert.deepEqual([chat.chat, chat.waiting_on_you], ["pos-1--pos-2", 1]);
    const open = w.ask({ ask: "threads", chat: "pos-1--pos-2" }, { judge });
    assert.deepEqual([open.threads.map((thread) => thread.topic), open.closed_count], [topics, closed]);
    assert.ok(!JSON.stringify(open).includes(hidden) && !JSON.stringify(open).includes(id));
    if (hidden === OLD_NOTE) assert.equal(w.ask({ ask: "threads", chat: id }, { judge }).found, false);
  }
});

test("a hit, an ask and an open thread say who their chat is with and what it is called, as the list does", async () => {
  const w = await office({
    ...twoPlaces(),
    "projects/fair/mail.md": "---\ntitle: The fair\n---\n" + note([line(at(1), "scribe", "courier", "[topic: Stalls] Pick a stall."), line(at(2), "claude", "everyone", "Stall noted.")]),
  });
  const heads = Object.fromEntries([...w.list("inbox"), ...w.list("team")].map((chat) => [chat.chat, { title: chat.title, with: chat.with }]));
  const head = ({ title, with: sides }) => ({ title, with: sides });
  const hits = ["stall", "still"].flatMap((q) => w.ask({ ask: "search", q }).hits);
  assert.equal(new Set(hits.map((hit) => hit.chat)).size, 2);
  for (const hit of hits) {
    assert.deepEqual(head(hit), heads[hit.chat]);
    assert.deepEqual(head(w.ask({ ask: "thread", thread: hit.thread }).thread), heads[hit.chat]);
  }
  for (const n of [1, 3]) obligations(w.store.sql).open({ source: "mail", noteId: idOf(n), thread: w.space.threads(idOf(n))[0].id.split(":")[1], position: "pos-1", owedBy: ME, at: Date.parse(at(1)) });
  const asked = w.ask({ ask: "asks" }).you;
  assert.deepEqual([...new Set(asked.map((each) => each.chat))].sort(), [idOf(3), "pos-1--pos-2"].sort());
  for (const each of asked) assert.deepEqual(head(each), heads[each.chat]);
  assert.deepEqual([heads[idOf(3)].title, heads[idOf(3)].with.map((each) => each.name)], ["The fair", ["Courier", "Scribe", "claude"]]);
});

test("a reader who can't open the positions is offered each bot once, by its own name, and no bare position", async () => {
  const w = await office({ ...twoPlaces(), "inbox/mail/direct/pos-2--pos-3.md": note([line(at(3), "planner", "role:pos-3", "[topic: Fix] Please fix."), line(at(4), "bug-basher", "planner", "Done.")]) });
  const judge = { sees: (row) => !row.path?.startsWith("organization/") };
  const { found } = w.ask({ ask: "search", q: "" }, { who: { userId: "acct-reader-02", handles: ["@lin"] }, judge });
  assert.deepEqual(found.map(({ id, name, seat: title }) => [id, name, title]), [["@ada", "@ada", ""], ["bug-basher", "Bug Basher", ""], ["planner", "Planner", ""]]);
});

test("a bot with no position is called by its name, and any other note in its folder by its title", async () => {
  const mail = note([line(at(1), "scribe", "role:pos-1", "[topic: Ink] Out of ink."), line(at(2), "@ada", "scribe", "Ordered.")]).replace("# Mail", "# Mail with Scribe");
  const w = await office({ "bots/ada/scribe/mail/ada.md": mail, "bots/ada/scribe/mail/desk.md": mail.replace("Mail with Scribe", "Desk repairs"), "projects/ink.md": mail.replace("Mail with Scribe", "Ink plan") });
  const titles = Object.fromEntries(w.list("inbox").map((chat) => [w.space.rows.byNoteId(chat.chat).path, [chat.title, ...chat.with.map((each) => each.name)]]));
  assert.deepEqual(titles, { "bots/ada/scribe/mail/ada.md": [null, "Scribe"], "bots/ada/scribe/mail/desk.md": ["Desk repairs", "Scribe"], "projects/ink.md": ["Ink plan", "Scribe"] });
  // Somebody who isn't in it is told who both sides are, with no title either.
  const [other] = w.ask({ ask: "search", q: "from:scribe" }, { who: { userId: "acct-reader-02", handles: ["@lin"] } }).hits.filter((hit) => hit.note.endsWith("/ada.md"));
  assert.deepEqual([other.title, other.with.map((each) => each.id)], [null, ["@ada", "pos-1", "scribe"]]);
});

test("an ask from a page says the page's title, and who wrote it when it was a comment", async () => {
  const w = await office({
    "projects/shed/about.md": '---\ntitle: Paint the shed\nassignee: "@ada"\n---\n# Shed\n',
    "projects/fence/plan.md": `# Mend the fence\n\n@planner count the posts by Dec 24.\n\n\`\`\`comments\nk3f9 "posts"\n- ${at(1)} @lin: @planner which wood, by Dec 23?\n- ${at(2)} Scribe: @planner price it by Dec 23.\n\`\`\`\n`,
  });
  const { rows, objects } = w.space;
  const deps = { rows, objects, noteText: noteTextIn(objects), inbox: () => null, orgCore: () => true, now: () => w.space.clock.now };
  assigneeRoutesWatch(appDb(w.store.sql), { ...deps, isMail: () => false, isBot: () => false, delegateOf: () => "scribe" }).sync(idOf(1), true);
  docAsksWatch(w.store.sql, { ...deps, bots: () => ({ cardOfMail: (name) => CARDS.find((each) => each.slug === name) ?? null }) }).sync(idOf(2), true);
  const answer = w.ask({ ask: "asks" });
  const said = (list) => list.map(({ source, topic, from, note, key }) => [source, topic, from, note, key[0]]).sort();
  assert.deepEqual(said(answer.you), [["comment", "Paint the shed", null, "projects/shed/about.md", "a"]], "a project assigned to the reader: nobody wrote a comment");
  assert.deepEqual(said(answer.directs), [
    ["comment", "Mend the fence", "@lin", "projects/fence/plan.md", "c"],
    ["comment", "Mend the fence", "scribe", "projects/fence/plan.md", "c"],
    ["comment", "Mend the fence", null, "projects/fence/plan.md", "l"],
  ].sort());
  assert.equal(answer.people.scribe.name, "Scribe");
  // A page the reader may not open is neither listed nor counted, so its title and writer are never said.
  const hidden = w.ask({ ask: "asks" }, { judge: { sees: (row) => !row.path?.startsWith("projects/fence/") } });
  assert.deepEqual([hidden.directs, hidden.counts.directs, JSON.stringify(hidden).includes("@lin")], [[], 0, false]);
});

test("everyone who reports to the reader is listed once, with old mail or none, and a position they can't open is not said", async () => {
  const w = await office({ "bots/ada/scribe/mail/desk.md": note([line(at(2), "scribe", "role:pos-1", "[topic: Ink] Out of ink.")]) });
  const chief = "acct-other-02";
  seedSeats(w.space.sql, [...SEATS, { ...seat("pos-4", "human", chief, "pos-1", "Head of growth"), handle: "@cho" }, seat("pos-5", "bot", null, "pos-1", "Nobody yet")]);
  const direct = () => w.ask({ ask: "chats", view: "inbox" }).chats.filter((chat) => chat.section === "directs");
  assert.deepEqual(direct().map((chat) => [chat.chat, ids(chat), chat.last_at]), [["pos-1--pos-2", ["pos-2"], null], ["pos-1--pos-4", ["pos-4"], null]], "the empty position is nobody to write to");
  assert.deepEqual([direct()[1].with[0].name, direct()[1].with[0].seat], ["@cho", "Head of growth"], "a person who never wrote is named as their position names them");
  assert.ok(!JSON.stringify(direct()).includes(chief), "no account id is said");
  assert.deepEqual(w.ask({ ask: "chats", view: "team" }).chats.filter((chat) => chat.last_at === null), []);
  const hidden = w.ask({ ask: "chats", view: "inbox" }, { judge: { sees: (row) => row?.path !== "organization/positions/pos-4.md" } });
  assert.ok(!JSON.stringify(hidden).includes("pos-4"));
  // Mail makes the row an ordinary one, however far down the pages it is.
  await w.space.make(idOf(40), "inbox/mail/direct/pos-1--pos-4.md", note([line(at(1, OLD), "@ada", "role:pos-4", "[topic: Fair] Coming?", { kind: "ask" })]));
  for (let n = 0; n < 60; n += 1) await w.space.make(idOf(n + 41), `bots/ada/scribe/mail/n${n}.md`, note([line(at(3), "scribe", "role:pos-1", `[topic: N${n}] Hello.`)]));
  const first = w.ask({ ask: "chats", view: "inbox" });
  assert.notEqual(first.next, null);
  assert.ok(first.chats.find((chat) => chat.chat === "pos-1--pos-4").last_at > 0);
  assert.deepEqual(first.chats.filter((chat) => chat.section === "directs").map((chat) => chat.chat).sort(), ["pos-1--pos-2", "pos-1--pos-4"]);
});

test("a bot with two of the positions that report to the reader is one row, and never someone else's chat again", async () => {
  // The bug hunter works a second position nobody has written to, and has signed lines in the reader's chat with the planner.
  const seats = [SEATS[0], SEATS[1], seat("pos-3", "bot", "bug-basher", "pos-1", "Bugs"), seat("pos-8", "bot", "bug-basher", "pos-1", "Tests")];
  const listed = async (more) => {
    const w = await office({ [PAIR_NOTE]: note([line(at(4), "planner", "role:pos-1", "[topic: Week] Ready?", { kind: "ask" }), line(at(5), "bug-basher", "role:pos-1", "[topic: Bugs] Two left.")]), ...more }, seats);
    return w.ask({ ask: "chats", view: "inbox" }).chats.map((chat) => [chat.chat, ids(chat), chat.last_at]);
  };
  const planner = ["pos-1--pos-2", ["pos-2"], Date.parse(at(5))];
  const theirs = (pos, minute) => ({ [`inbox/mail/direct/pos-1--${pos}.md`]: note([line(at(minute), "bug-basher", "role:pos-1", "[topic: Own] Hello.")]) });
  assert.deepEqual(await listed({}), [planner, ["pos-1--pos-3", ["pos-3"], null]], "no mail with either position: the first");
  assert.deepEqual(await listed(theirs("pos-3", 3)), [planner, ["pos-1--pos-3", ["pos-3"], Date.parse(at(3))]]);
  assert.deepEqual(await listed(theirs("pos-8", 3)), [planner, ["pos-1--pos-8", ["pos-8"], Date.parse(at(3))]]);
});

/** Threads waiting on the reader, a direct and someone below, by position, by name and by slug; and two that wait on nobody now. */
const waitsWorld = () =>
  office({
    [PAIR_NOTE]: note([
      line(at(1), "planner", "role:pos-1", "[topic: One] Which?", { kind: "ask" }),
      line(at(2), "planner", "role:pos-1", "[topic: Two] And this?", { kind: "ask" }),
      line(at(3), "@ada", "role:pos-2", "[topic: Three] Ready?", { kind: "ask" }),
      line(at(4), "@ada", "planner", "[topic: Four] By name?", { kind: "ask" }),
      line(at(5), "planner", "role:pos-1", "[topic: Five] Done?", { kind: "ask" }),
      line(at(6), "@ada", "role:pos-2", "Yes.", { re: at(5) }),
    ]),
    "inbox/mail/direct/pos-2--pos-3.md": note([line(at(7), "planner", "role:pos-3", "[topic: Six] Fix it?", { kind: "ask" })]),
    "projects/old/mail.md": note([line(at(1, 1), "planner", "role:pos-1", "Before subjects, and quiet since.", { kind: "ask" })]),
    "projects/scribe/mail.md": note([line(at(8), "planner", "scribe", "[topic: Seven] Not under the reader.", { kind: "ask" })]),
  });
const topicsOf = (answer) => ["you", "directs", "team"].map((key) => answer[key].map((each) => each.topic).sort());

test("every thread that waits on the reader, a direct or the team is in Asks and in its count", async () => {
  const w = await waitsWorld();
  const answer = w.ask({ ask: "asks" });
  assert.deepEqual(topicsOf(answer), [["One", "Two"], ["Five", "Four", "Three"], ["Six"]], "Five waits on the direct since the reader answered them");
  assert.deepEqual(answer.counts, { you: 2, directs: 3, team: 1 });
  assert.deepEqual(askCounts(w.store, everything, PERSON, { now: w.space.clock.now + 48 * 3600000 }), answer.counts, "the number on the rail is the page's");
  const waiting = w.list("inbox").flatMap((chat) => w.ask({ ask: "threads", chat: chat.chat }).threads).filter((each) => each.waiting_on === "pos-1").map((each) => each.thread).sort();
  assert.deepEqual(answer.you.map((each) => each.thread).sort(), waiting, "just the threads that say so");
  assert.deepEqual(answer.you.map(({ from, waiting_on: on, source }) => [from, on, source]), [["planner", "pos-1", "mail"], ["planner", "pos-1", "mail"]]);
});

test("an ask with an obligation is listed once, and a wait that ended by itself not at all", async () => {
  const w = await waitsWorld();
  const [one, old] = [w.space.threads(idOf(1)).find((each) => each.topic === "One"), w.space.threads(idOf(3))[0]];
  const owed = obligations(w.store.sql);
  owed.open({ source: "mail", noteId: idOf(1), thread: one.id.split(":")[1], position: "pos-1", owedBy: ME, at: Date.parse(at(1)) });
  owed.open({ source: "mail", noteId: idOf(3), thread: old.id.split(":")[1], position: "pos-1", owedBy: ME, at: Date.parse(at(1, 1)) });
  const answer = w.ask({ ask: "asks" });
  assert.deepEqual([topicsOf(answer)[0], answer.counts.you], [["One", "Two"], 2]);
  assert.match(answer.you.find((each) => each.topic === "One").ask, /^ob-/);
  // Owed by a direct's position and handled by the reader: theirs, and not listed again under the direct.
  const three = w.space.threads(idOf(1)).find((each) => each.topic === "Three");
  owed.open({ source: "mail", noteId: idOf(1), thread: three.id.split(":")[1], position: "pos-2", owedBy: "planner", handledBy: ME, via: "assistant", power: "mail", at: Date.parse(at(3)) });
  assert.deepEqual(topicsOf(w.ask({ ask: "asks" })).slice(0, 2), [["One", "Three", "Two"], ["Five", "Four"]]);
});

test("asks page past fifty with obligations and waits mixed, each once", async () => {
  const lines = Array.from({ length: 70 }, (_, n) => line(new Date(Date.parse(at(1)) + n * 1000).toISOString(), "planner", "role:pos-1", `[topic: Ask ${n}] Well?`, { kind: "ask" }));
  const w = await office({ [PAIR_NOTE]: note(lines) });
  for (const [n, thread] of w.space.threads(idOf(1)).entries()) if (n % 2) obligations(w.store.sql).open({ source: "mail", noteId: idOf(1), thread: thread.id.split(":")[1], position: "pos-1", owedBy: ME, at: thread.since });
  const got = [];
  for (let next; next !== null; ) {
    const answer = w.ask({ ask: "asks", ...(next === undefined ? {} : { next }) });
    got.push(...answer.you);
    next = answer.next;
  }
  assert.deepEqual(got.map((each) => each.topic), Array.from({ length: 70 }, (_, n) => `Ask ${69 - n}`));
});

test("attack: a hidden thread is in no ask and no count", async () => {
  const w = await waitsWorld();
  const answer = w.ask({ ask: "asks" }, { judge: { sees: (row) => row.path !== PAIR_NOTE } });
  assert.deepEqual([topicsOf(answer), answer.counts], [[[], [], ["Six"]], { you: 0, directs: 0, team: 1 }]);
  assert.ok(!JSON.stringify(answer).includes(idOf(1)));
});

test("several chats' threads in one ask are what each chat's own ask answers", async () => {
  const w = await waitsWorld();
  const chats = [...new Set(["inbox", "team"].flatMap((view) => w.list(view).map((chat) => chat.chat)))];
  assert.ok(chats.length >= 3);
  for (const closed of [undefined, true]) {
    const more = closed === undefined ? {} : { closed };
    const answer = w.ask({ ask: "threads", chats: [...chats, chats[0]], ...more });
    const alone = chats.map((chat) => {
      const { threads, closed_count, next } = w.ask({ ask: "threads", chat, ...more });
      return { chat, threads, closed_count, next };
    });
    assert.deepEqual(answer.chats, alone, "each once, in the order asked");
    for (const { threads } of answer.chats) for (const { last_from: from } of threads) assert.ok(answer.people[from], "everybody in it is named");
  }
});

test("a list of chats that is empty, too long, or mixed with one chat or a cursor is refused", async () => {
  const w = await waitsWorld();
  const key = "pos-1--pos-2";
  for (const fields of [{ chats: [] }, { chats: key }, { chats: [key, 7] }, { chats: Array.from({ length: 11 }, (_, n) => `pos-1--pos-${n}`) }, { chats: [key], chat: key }, { chats: [key], next: "x" }, { chats: [key], closed: "yes" }]) {
    assert.equal(w.ask({ ask: "threads", ...fields }).error, "invalid_request", JSON.stringify(fields));
  }
  assert.equal(w.ask({ ask: "threads", chats: Array.from({ length: 10 }, (_, n) => `pos-1--pos-${n + 2}`) }).chats.length, 10);
});

test("attack: a hidden chat among several answers as one that is not there, and the rest still answer", async () => {
  const w = await waitsWorld();
  const answer = w.ask({ ask: "threads", chats: ["pos-1--pos-2", "pos-1--pos-9", "pos-2--pos-3"] }, { judge: { sees: (row) => row.path !== PAIR_NOTE } });
  assert.deepEqual(answer.chats.slice(0, 2), [{ chat: "pos-1--pos-2", found: false }, { chat: "pos-1--pos-9", found: false }]);
  assert.deepEqual(answer.chats[2].threads.map((each) => each.topic), ["Six"]);
  assert.ok(!JSON.stringify(answer).includes(idOf(1)));
});

test("each ask says whether an assistant has been through it, a direct's too, and one with no obligation", async () => {
  const w = await waitsWorld();
  const asks = () => Object.values(w.ask({ ask: "asks" })).filter(Array.isArray).flat().filter((each) => each.ask !== undefined);
  assert.ok(asks().length === 6 && asks().every((each) => each.looked === null));
  const [mine, theirs] = ["One", "Three"].map((topic) => asks().find((each) => each.topic === topic).ask);
  assert.match(mine, /^wait-/);
  const now = w.space.clock.now;
  serveAsksLeave(w.store, { ...PERSON, asks: [mine, theirs], seen: now, why: "Yours to call" }, everything, { now });
  const left = asks().filter((each) => each.looked !== null);
  assert.deepEqual(left.map((each) => each.topic).sort(), ["One", "Three"]);
  assert.deepEqual([left[0].looked.by, left[0].looked.at, left[0].looked.why], ["@ada", now, "Yours to call"]);
});

/** Every note read, as an object in production is once its fill is done. */
async function filled(w) {
  for (let n = 0; n < 20 && !w.store.mailRows.writer.ready(); n += 1) await w.store.mailRows.run();
  assert.ok(w.store.mailRows.writer.ready());
}

test("an ask whose line left its note leaves Asks and its count, and comes back with the line", async () => {
  const w = await waitsWorld();
  await filled(w);
  const owed = obligations(w.store.sql);
  for (const thread of w.space.threads(idOf(1)).filter((each) => ["One", "Two"].includes(each.topic))) owed.open({ source: "mail", noteId: idOf(1), thread: thread.id.split(":")[1], position: "pos-1", owedBy: ME, at: thread.since });
  const text = new TextDecoder().decode(w.store.objects.get(`notes/${idOf(1)}.md`).body);
  const without = text.split("\n").filter((each) => !each.includes("[topic: One]")).join("\n");
  assert.notEqual(without, text);
  await w.space.put(idOf(1), without);
  const answer = w.ask({ ask: "asks" });
  assert.deepEqual([topicsOf(answer)[0], answer.counts.you], [["Two"], 1]);
  // Every line gone, and with it the note's mail.
  await w.space.put(idOf(1), "# Nothing here\n");
  assert.deepEqual(topicsOf(w.ask({ ask: "asks" })), [[], [], ["Six"]]);
  await w.space.put(idOf(1), text);
  assert.deepEqual(topicsOf(w.ask({ ask: "asks" }))[0], ["One", "Two"]);
});

test("rows still being filled, or behind for a note, drop no ask", async () => {
  const w = await waitsWorld();
  await filled(w);
  obligations(w.store.sql).open({ source: "mail", noteId: idOf(1), thread: "t_9zzz", position: "pos-1", owedBy: ME, at: Date.parse(at(1)) });
  assert.equal(w.ask({ ask: "asks" }).counts.you, 2);
  const behind = { ...w.store, mailRows: { ...w.store.mailRows, whole: () => false } };
  assert.equal(serveMailRowAsk(behind, { ...PERSON, ask: "asks" }, everything, { now: w.space.clock.now }).counts.you, 3);
});

test("a bot's update leaves the thread waiting on it and says so, until it answers or is asked again", async () => {
  const pair = "inbox/mail/direct/pos-1--pos-2.md";
  const asked = line(at(1), "@ada", "role:pos-2", "[topic: Slip] How is it going?", { kind: "ask" });
  const update = line(at(2), "planner", "everyone", "Under way.", { re: at(1), kind: "ack" });
  const read = async (...lines) => {
    const w = await office({ [pair]: note(lines) });
    const [thread] = w.ask({ ask: "threads", chat: "pos-1--pos-2" }).threads;
    const opened = w.ask({ ask: "thread", thread: thread.thread }).thread;
    const ask = serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, everything, { now: w.space.clock.now + 86400000, leftFirst: true }).directs[0];
    return [thread.waiting_on, thread.progress, opened.progress, ask?.progress];
  };
  assert.deepEqual(await read(asked), ["pos-2", undefined, undefined, undefined]);
  assert.deepEqual(await read(asked, update), ["pos-2", true, true, true], "signed by its name, asked by its position");
  assert.deepEqual(await read(asked, update, line(at(3), "@ada", "role:pos-2", "And now?", { re: at(1) })), ["pos-2", undefined, undefined, undefined], "asked again");
  assert.deepEqual(await read(asked, line(at(2), "@ada", "everyone", "Thanks.", { re: at(1), kind: "ack" })), ["pos-2", undefined, undefined, undefined], "the asker's own is no reply");
  assert.deepEqual(await read(asked, line(at(2), "scribe", "everyone", "Noted.", { re: at(1), kind: "ack" })), ["pos-2", undefined, undefined, undefined], "nor is somebody else's");
  assert.deepEqual(await read(asked, update, line(at(3), "planner", "everyone", "Done.", { re: at(1) })), [null, undefined, undefined, undefined], "answered");
});

test("the inbox shows the complete request and keeps updates and other threads out of it", async () => {
  const request = "May we publish the new cover? " + "Proof for the publisher. ".repeat(20) + "Only the first edition.";
  const w = await office({
    [PAIR_NOTE]: note([
      line(at(1), "planner", "role:pos-1", "[topic: Cover] [approval] " + request, { kind: "ask" }),
      line(at(2), "planner", "role:pos-1", "Edited elsewhere", { re: at(1), kind: "ack" }),
      line(at(3), "planner", "role:pos-1", "[topic: Copy] Proofread the release.", { kind: "ask" }),
    ]),
  });
  const page = (judge = everything) => serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, judge, { now: w.space.clock.now, leftFirst: true });
  const row = page().you.find((each) => each.topic === "Cover");
  assert.deepEqual([row.interaction.id, row.interaction.body, row.interaction.expects, row.interaction.next], [row.ask, request, "approval", "answer"]);
  assert.equal(w.ask({ ask: "asks" }).you.find((each) => each.topic === "Cover").interaction.body, "Cover", "a summary exposes the topic only");
  assert.equal(page({ sees: (row) => row.path !== PAIR_NOTE }).you.length, 0);
});

test("assignment and comment interactions retain their own words independent of note titles", async () => {
  const request = "Check both versions. ".repeat(25) + "Report any gaps.";
  const comment = "@planner " + "Inspect each box. ".repeat(21) + "Reply by Dec 23.";
  const w = await office({
    "projects/shop/about.md": '---\ntitle: Shop\nassignee: "@ada"\nexpects: decision\nask: "' + request + '"\n---\n# Shop\n',
    "projects/warehouse/plan.md": '# Stock\n\n```comments\nk3f9 "stock"\n- ' + at(1) + " @lin: " + comment + '\n```\n',
  });
  const { rows, objects } = w.space;
  const deps = { rows, objects, noteText: noteTextIn(objects), inbox: () => null, orgCore: () => true, now: () => w.space.clock.now };
  assigneeRoutesWatch(appDb(w.store.sql), { ...deps, isMail: () => false, isBot: () => false, delegateOf: () => "scribe" }).sync(idOf(1), true);
  docAsksWatch(w.store.sql, { ...deps, bots: () => ({ cardOfMail: (name) => CARDS.find((each) => each.slug === name) ?? null }) }).sync(idOf(2), true);
  const page = (judge = everything) => serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, judge, { now: w.space.clock.now + 86400000, leftFirst: true });
  const { you, directs } = page();
  assert.deepEqual([you[0].interaction.body, you[0].interaction.source], [request, "project"]);
  assert.equal(you[0].interaction.expects, "decision", "the requested answer overrides ambiguous wording");
  assert.equal(directs[0].interaction.body, comment);
  assert.equal(JSON.stringify(page({ sees: (row) => !row.path?.startsWith("projects/") })).includes("Inspect each box"), false);
});

test("when the asker needs to accept, the interaction shows the answer", async () => {
  const w = await office({
    [PAIR_NOTE]: note([
      line(at(1), "@ada", "role:pos-2", "[topic: Cover] What was the verdict?", { kind: "ask" }),
      line(at(2), "planner", "role:pos-1", "[answer] Ready for print.", { re: at(1) }),
    ]),
  });
  const page = serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, everything, { now: w.space.clock.now, leftFirst: true });
  const [row] = page.you;
  assert.deepEqual([row.interaction.type, row.interaction.next, row.interaction.body], ["answer", "accept", "Ready for print."]);
});

test("acceptance of a lifecycle review belongs to the sheet with one live request", async () => {
  const w = await office({ "projects/book/lifecycle.csv": "step\nProofread\n" });
  const { sql } = w.store;
  keepRequests(appDb(sql), idOf(1), [{ thread: "lifecycle:proof", person: "@ada", topic: "Proofread", expects: "approval" }]);
  const save = (steps) => keepOwnSteps(appDb(sql), { noteId: idOf(1), steps, at: w.space.clock.now });
  const read = (judge = everything) => serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, judge, { now: w.space.clock.now, leftFirst: true }).you;
  const step = { id: "proof", type: "review", step: "Proofread", instructions: "Check the final proofs", state: "open" };
  save([{ step, person: "@ada", role: "approve" }]);
  const [item] = read();
  assert.deepEqual([item.interaction.source, item.interaction.body, item.interaction.expects], ["lifecycle", "Proofread", "approval"]);
  assert.equal(item.approval, false, "a hint never upgrades the authority of an ask");
  save([{ step, person: "@ada", role: "approve" }]);
  assert.deepEqual(read().map((row) => row.ask), [item.ask]);
  assert.deepEqual(read({ sees: ({ path }) => !path?.endsWith("lifecycle.csv") }), []);
  save([]);
  assert.deepEqual(read(), []);
});

test("moving a request into an unreadable archive removes its obligation from the inbox", async () => {
  const w = await office({
    [PAIR_NOTE]: note([line(at(1), "planner", "role:pos-1", "[topic: Cover] May we publish?", { kind: "ask" })]),
    "archive/private.md": "# Copy",
  });
  const [one] = w.space.threads(idOf(1));
  obligations(w.store.sql).open({ source: "mail", noteId: idOf(1), thread: one.id.split(":")[1], position: "pos-1", owedBy: ME, at: one.since });
  w.space.sql.exec("UPDATE ws_mail_threads SET archived = ? WHERE note_id = ?", idOf(2), idOf(1));
  w.space.sql.exec("UPDATE ws_mail_messages SET archived = ? WHERE note_id = ?", idOf(2), idOf(1));
  const read = (judge) => serveMailRowAsk(w.store, { ...PERSON, ask: "asks" }, judge, { now: w.space.clock.now, leftFirst: true });
  assert.equal(read(everything).you[0].interaction.body, "May we publish?");
  const hidden = read({ sees: ({ path }) => path !== "archive/private.md" });
  assert.deepEqual([hidden.you, hidden.counts.you], [[], 0]);
});
