// Asks from docs (agent mail v2 change 6, `src/workspaceStore/docAsks.js`, `docAskLines.js`; approved by the owner,
// 2026-12-05): a line or comment that tags a bot with a time is a real ask in that bot's queue, with its due time, and
// leaves it when the line is ticked or removed or the thread is answered. Untagged comments reach the note's owner.
// Fake values only.
//
// Sabotage: drop `queue?.add?.(...)` from `docAsks.js` → "a line asks its bot" fails; drop the `quiet` start-clean
// rule → "a note already here starts clean" fails; drop `queue?.dropDoc?.(...)` → "ticked leaves the queue" fails;
// put `first &&` back on the owner in `commentRecipients.js` → "untagged reply reaches the owner" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import { bodyLines, docAsks, dueOf, zonedTime } from "../src/workspaceStore/docAskLines.js";
import { docAsksWatch } from "../src/workspaceStore/docAsks.js";
import { botInbox, isOwedAsk } from "../src/workspaceStore/botInbox.js";
import { recipientsFor } from "../src/workspaceStore/commentRecipients.js";
import { botCheckAnswer, mergeDocAsks } from "../src/orient/botCheck.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { noCard } from "./cardRead.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

// Sat Dec 5 2026, 8:00 PM ET.
const NOW = Date.parse("2026-12-06T01:00:00.000Z");
const et = (y, m, d, h, min) => zonedTime(y, m, d, h, min, "America/New_York");
const BOTS = new Set(["workhorse", "grok-bot"]);
const botOf = (tag) => (BOTS.has(tag) ? tag : null);

test("due times: weekday, date, time alone, zones and relative days, read in ET", () => {
  assert.equal(dueOf("@workhorse by Sat 3 PM", NOW), et(2026, 12, 5, 15, 0));
  assert.equal(dueOf("@workhorse by Sun 9:00 AM", NOW), et(2026, 12, 6, 9, 0));
  assert.equal(dueOf("due Dec 7 12:00 PM ET", NOW), et(2026, 12, 7, 12, 0));
  assert.equal(dueOf("before 5 AM", NOW), et(2026, 12, 6, 5, 0));
  assert.equal(dueOf("by 9 PM", NOW), et(2026, 12, 5, 21, 0));
  assert.equal(dueOf("by 2 PM", NOW), et(2026, 12, 6, 14, 0), "a time that passed hours ago is tomorrow's");
  assert.equal(dueOf("by tomorrow", NOW), et(2026, 12, 6, 23, 59));
  assert.equal(dueOf("by 2026-12-08 10:30", NOW), et(2026, 12, 8, 10, 30));
  assert.equal(dueOf("by 12/9 noon", NOW), et(2026, 12, 9, 12, 0));
  assert.equal(dueOf("by Mon 9 AM PT", NOW), zonedTime(2026, 12, 7, 9, 0, "America/Los_Angeles"));
  assert.equal(dueOf("due Jan 2", NOW), et(2027, 1, 2, 23, 59), "a month and day with no year is the nearest");
  for (const none of ["by the way", "@workhorse can you look", "by satisfying the check", "stand by 5", "due to rain", "by may"]) assert.equal(dueOf(none, NOW), null, none);
});

test("which lines are read: not front matter, fences, inline code or comments", () => {
  const text = ["---", "owner: @workhorse by Sat 3 PM", "---", "a line", "```csv", "6,@workhorse by Sat 3 PM", "```", "see `@workhorse by Sat 3 PM`", "last"].join("\n");
  assert.deepEqual(bodyLines(text).map((line) => line.trim()), ["a line", "see", "last"]);
});

test("a line or comment that tags a bot with a time is an ask; a person, a ticked or struck line is not", () => {
  let text = [
    "# Plan",
    "- @workhorse by Sun 1 AM: piece A",
    "- [x] @workhorse by Sat 3 PM: done already",
    "~~@grok-bot by Sat 3 PM~~",
    "- @ada by Sat 3 PM",
    "- @grok-bot please look",
    "- @grok-bot and @workhorse due Dec 7 12:00 PM",
  ].join("\n");
  const outcome = comments.addThread(text, { quote: "Plan", author: "@ada", body: "@grok-bot by Mon 9 AM?", at: "2026-12-06T00:50:00Z" });
  text = comments.applyChanges(text, outcome.changes);
  const asks = docAsks(text, { botOf, comments: comments.parseComments(text).threads, now: NOW });
  const lines = asks.filter((ask) => ask.thread === null);
  assert.deepEqual(lines.map((ask) => ask.bot).sort(), ["grok-bot", "workhorse", "workhorse"]);
  assert.ok(lines.some((ask) => ask.bot === "workhorse" && ask.due === et(2026, 12, 6, 1, 0)));
  const fromComment = asks.find((ask) => ask.thread === outcome.id);
  assert.equal(fromComment.bot, "grok-bot");
  assert.equal(fromComment.due, et(2026, 12, 7, 9, 0));
  for (const ask of asks) assert.equal(JSON.stringify(ask).includes("piece A"), false, "never the words");
  // The bot answering in the thread, or the thread resolved, ends the comment's ask.
  const answered = comments.applyChanges(text, comments.appendEvent(text, { thread: outcome.id, kind: "comment", author: "Grok Bot", body: "on it", at: "2026-12-06T00:55:00Z" }).changes);
  assert.equal(docAsks(answered, { botOf, comments: comments.parseComments(answered).threads, now: NOW }).some((ask) => ask.thread !== null), false);
});

function world({ orgCore = false } = {}) {
  const { sql } = durableSqlite();
  let clock = NOW;
  const notes = new Map();
  const inbox = botInbox(sql, { rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) }, now: () => clock });
  const watch = docAsksWatch(sql, {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null), byPath: (path) => ({ noteId: [...notes].find(([, note]) => note.path === path)?.[0] }) },
    objects: { get: (key) => { const id = /^notes\/(.+)\.md$/.exec(key)?.[1]; return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null; } },
    inbox: () => inbox,
    bots: () => ({ cardOfMail: (mail) => (BOTS.has(mail) ? { slug: mail, path: `bots/${mail}/about.md`, props: { mail_name: mail } } : null) }),
    defer: (work) => work(),
    now: () => clock,
    orgCore: () => orgCore,
  });
  const save = (id, path, text, created = false) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true, created });
  };
  return { inbox, watch, save, notes, tick: (ms) => (clock += ms), sql };
}

test("a line asks its bot: one ask in its queue with the due time, listed by its check", { skip }, () => {
  const { inbox, save } = world();
  save("n1", "projects/plan.md", "# Plan\n", true);
  assert.equal(inbox.check("workhorse").length, 0);
  save("n1", "projects/plan.md", "# Plan\n- @workhorse by Sun 1 AM: piece A\n");
  const items = inbox.check("workhorse");
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "doc");
  assert.equal(items[0].note, "projects/plan.md");
  assert.equal(items[0].due, et(2026, 12, 6, 1, 0));
  assert.equal(items[0].ask, true);
  assert.equal(isOwedAsk({ kind: "doc", note: "projects/plan.md" }), true);
  assert.deepEqual(inbox.counts().find((each) => each.bot === "workhorse")?.count, 1);
  // Saving again, or an edit elsewhere, adds nothing more.
  save("n1", "projects/plan.md", "# Plan\nintro\n- @workhorse by Sun 1 AM: piece A\n");
  assert.equal(inbox.check("workhorse").length, 1);
});

test("ticked, removed or closed: leaves the queue, and a closed ask is not added again while its line stays", { skip }, () => {
  const { inbox, save } = world();
  save("n1", "projects/plan.md", "- @workhorse by Sun 1 AM: A\n- @grok-bot by Sun 2 AM: B\n", true);
  assert.equal(inbox.check("workhorse").length, 1);
  assert.equal(inbox.check("grok-bot").length, 1);
  save("n1", "projects/plan.md", "- [x] @workhorse by Sun 1 AM: A\n- @grok-bot by Sun 2 AM: B\n");
  assert.equal(inbox.check("workhorse").length, 0, "ticked leaves the queue");
  inbox.close("grok-bot", { noteId: "n1", note: "projects/plan.md" });
  save("n1", "projects/plan.md", "- [x] @workhorse by Sun 1 AM: A\n- @grok-bot by Sun 2 AM: B\nmore\n");
  assert.equal(inbox.check("grok-bot").length, 0, "closed stays closed");
  // A new time is a new ask.
  save("n1", "projects/plan.md", "- [x] @workhorse by Sun 1 AM: A\n- @grok-bot by Sun 4 AM: B\n");
  assert.equal(inbox.check("grok-bot").length, 1);
  save("n1", "projects/plan.md", "nothing asked\n");
  assert.equal(inbox.check("grok-bot").length, 0, "removed leaves the queue");
});

test("a note already here starts clean: its old asks tell nobody, a line written after does", { skip }, () => {
  const { inbox, save } = world();
  save("old", "projects/old.md", "- @workhorse by Sat 3 PM: from before\n");
  assert.equal(inbox.check("workhorse").length, 0);
  save("old", "projects/old.md", "- @workhorse by Sat 3 PM: from before\n- @workhorse by Mon 9 AM: new\n");
  const items = inbox.check("workhorse");
  assert.equal(items.length, 1);
  assert.equal(items[0].due, et(2026, 12, 7, 9, 0));
});

test("a new note saved before its row is read as new once its row lands", { skip }, () => {
  const { inbox, watch, notes } = world();
  watch.noted("notes/n9.md", { changed: true, created: true });
  notes.set("n9", { path: "projects/new.md", text: "@workhorse by Mon 9 AM\n" });
  watch.treeChanged({ paths: ["projects/new.md"] });
  assert.equal(inbox.check("workhorse").length, 1);
});

test("mail notes are the mail watch's, and a stale due time is no ask", { skip }, () => {
  const { inbox, save } = world();
  save("m1", "areas/ops/mail/ada.md", "@workhorse by Sun 1 AM\n", true);
  save("n2", "projects/x.md", "@workhorse by 2026-11-01 9:00\n", true);
  assert.equal(inbox.check("workhorse").length, 0);
});

test("the check shows a doc ask with its due time in ET, and a comment's ask on the comment's own line", async () => {
  const merged = mergeDocAsks([
    { kind: "comment", note: "projects/plan.md", thread: "k7f2", from: "@ada", at: NOW, text: "@grok-bot by Mon 9 AM?" },
    { kind: "doc", note: "projects/plan.md", thread: "k7f2", due: et(2026, 12, 7, 9, 0), at: NOW },
    { kind: "doc", note: "projects/plan.md", due: et(2026, 12, 6, 1, 0), at: NOW },
  ]);
  assert.equal(merged.length, 2);
  const store = { treeFacts: noCard, objectBots: { check: async () => ({ previousAt: NOW - 60_000, items: merged }) }, speaker: null };
  const answer = await botCheckAnswer(store, "Grok Bot", null, NOW, async () => [{ bot: "grok-bot", name: "Grok Bot" }]);
  const text = answer.content[0].text;
  assert.match(text, /tagged in a comment by @ada, .*due Mon Dec 7 9:00 AM ET/);
  assert.match(text, /ask from a doc \(a line in the note\), due Sun Dec 6 1:00 AM ET: projects\/plan.md/);
  assert.match(text, /tick or remove the line/);
});

test("an untagged comment reaches the note's owner, in a reply too; a tagged reply does not", () => {
  const base = { author: "@ada", earlier: ["@ada"], holders: [], owner: "@kim", follows: { subscribed: new Set(), unsubscribed: new Set(), muted: new Set() }, thread: "k7f2", botOf: () => null, sees: () => true, delegateOf: () => null };
  assert.equal(recipientsFor({ ...base, first: false, tags: [] }).to.get("@kim")?.reason, "owner");
  assert.equal(recipientsFor({ ...base, first: false, tags: ["bo"] }).to.has("@kim"), false);
  assert.equal(recipientsFor({ ...base, first: false, tags: [], follows: { ...base.follows, muted: new Set(["@kim|k7f2"]) } }).to.has("@kim"), false, "a muted thread stays quiet");
});

test("a project's several owners each hear an untagged comment", () => {
  const base = { author: "@ada", earlier: [], holders: [], owner: ["@kim", "grok-bot"], follows: { subscribed: new Set(), unsubscribed: new Set(), muted: new Set() }, thread: "k7f2", botOf: (tag) => (tag === "grok-bot" ? "grok-bot" : null), sees: () => true, delegateOf: () => null };
  const to = recipientsFor({ ...base, first: true, tags: [] }).to;
  assert.equal(to.get("@kim")?.reason, "owner");
  assert.equal(to.get("grok-bot")?.reason, "owner");
});

const sessionPath = "bots/owner/worker/sessions/2026-12-06T00-50-00Z.md";
const quote = "- Helper used `orient`: 6 new for @workhorse: lifecycle step due Mon 6 PM";
const transcript = '---\nkind: bot-session\nbot: "Worker"\n---\n# Run\n' + quote + "\n";

test("runner session prose is not a new assignment, but real comments still ask", { skip }, () => {
  const { inbox, save } = world();
  const thread = comments.addThread(transcript, { quote: "Run", author: "@ada", body: "@grok-bot by Mon 9 AM?", at: "2026-12-06T00:50:00Z" });
  save("s", sessionPath, comments.applyChanges(transcript, thread.changes), true);
  assert.equal(inbox.check("workhorse").length, 0);
  assert.equal(inbox.check("grok-bot")[0].thread, thread.id);
  save("other", "bots/owner/worker/sessions/plan.md", transcript, true);
  save("user", sessionPath.replace("worker/", "other/"), quote, true);
  assert.equal(inbox.check("workhorse").length, 2);
});

test("SUPA-228 Step 0: a doc ask opens an obligation under CONTEXT_ORG_CORE, and leaving the note is its receipt", { skip }, () => {
  const off = world();
  off.save("n1", "projects/plan.md", "# Plan\n", true);
  off.save("n1", "projects/plan.md", "# Plan\n- @workhorse by Sun 1 AM: piece A\n");
  assert.equal(obligations(off.sql).openFor("workhorse").length, 0, "flag off opens nothing");
  const { save, sql } = world({ orgCore: true });
  save("n1", "projects/plan.md", "# Plan\n", true);
  save("n1", "projects/plan.md", "# Plan\n- @workhorse by Sun 1 AM: piece A\n");
  const [open] = obligations(sql).openFor("workhorse");
  assert.deepEqual([open.source, open.owed_by, open.due_at], ["comment", "workhorse", et(2026, 12, 6, 1, 0)]);
  save("n1", "projects/plan.md", "# Plan\n- [x] @workhorse by Sun 1 AM: piece A\n");
  assert.equal(obligations(sql).openFor("workhorse").length, 0);
  assert.equal(obligations(sql).get(open.id).receipt.kind, "resolve");
});
