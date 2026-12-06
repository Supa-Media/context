// The workspace board (`packages/shared/src/mailBoard.cjs`, `src/tools/notes/mailBoard.js`,
// `src/workspaceStore/boardWatch.js`; agent mail v2, change 10): one internal note per workspace for announcements and
// FYIs. Posts are team-only, never asks, carry no personal data or secrets, are kept 30 days, and a mention reaches only
// a bot that could read the post. Fake values only.
//
// Sabotage: drop the visibility test in `boardPostRefusal` → "a board that is not team takes no posts" fails; drop
// `couldRead` in `boardWatch.js` → "a bot whose person can't read the board is never told" fails; drop
// `withBoardPruned` from `mail.js` → "a post drops threads older than 30 days" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import mail from "../../../packages/shared/src/mail.cjs";
import board from "../../../packages/shared/src/mailBoard.cjs";
import { boardSendRefusal, withBoardPruned } from "../src/tools/notes/mailBoard.js";
import { boardWatch, BOARD_FIRST_SEEN_FRESH_MS } from "../src/workspaceStore/boardWatch.js";
import { botInbox, isOwedAsk } from "../src/workspaceStore/botInbox.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

function post(text, entry) {
  const outcome = mail.appendMail(text, entry);
  assert.equal(outcome.error, undefined, outcome.error);
  return comments.applyChanges(text, outcome.changes);
}

test("the board is board.md at the workspace's top, and nothing else", () => {
  assert.equal(board.BOARD_PATH, "board.md");
  assert.equal(board.isBoardPath("board.md"), true);
  assert.equal(board.isBoardPath("/board.md"), true);
  assert.equal(board.isBoardPath("areas/board.md"), false);
  assert.equal(board.isBoardPath("Board.md"), false);
  assert.equal(board.BOARD_KEPT_DAYS, 30);
});

test("a board that is not team takes no posts", () => {
  assert.match(board.boardPostRefusal({ visibility: "private", to: "everyone", mailKind: "note", text: "Deploy at 3" }), /members and bots.*private now.*Set it to team/);
  assert.match(board.boardPostRefusal({ visibility: "", to: "everyone", mailKind: "note", text: "Deploy at 3" }), /not team/);
  assert.equal(board.boardPostRefusal({ visibility: "team", to: "everyone", mailKind: "note", text: "Deploy at 3" }), null);
});

test("an ask or an interrupt is never posted, and a post goes to everyone", () => {
  assert.match(board.boardPostRefusal({ visibility: "team", to: "everyone", mailKind: "ask", text: "who has this?" }), /never asks.*mail one reader/);
  assert.match(board.boardPostRefusal({ visibility: "team", to: "everyone", mailKind: "interrupt", text: "stop" }), /never asks/);
  assert.match(board.boardPostRefusal({ visibility: "team", to: "ops-bot", mailKind: "note", text: "fyi" }), /goes to everyone.*@ops-bot/);
});

test("personal data and secrets are refused, run ids, times and handles are not", () => {
  const refused = (text) => board.boardPostRefusal({ visibility: "team", to: "everyone", mailKind: "note", text });
  assert.match(refused("reach me at nora@example.test"), /an email address/);
  assert.match(refused("call 555-010-1234 tonight"), /a phone number/);
  assert.match(refused("call +1 (555) 010-1234"), /a phone number/);
  assert.match(refused(`-----BEGIN RSA ${"PRIVATE"} KEY-----`), /a private key/);
  assert.match(refused(`key ${"sk-"}${"a".repeat(24)}`), /an API key or token/);
  assert.match(refused(`token: ${"x".repeat(20)}`), /a secret value/);
  assert.match(refused(`eyJ${"a".repeat(10)}.${"b".repeat(10)}.${"c".repeat(10)}`), /a web token/);
  for (const fine of ["Deploy run 47026567635 is live at 2026-12-06T12:00:00Z", "@ops-bot shipped #331 at 11:05 PM ET", "4,682 checks pass", "context#210-#220 live"]) {
    assert.equal(refused(fine), null, fine);
  }
});

test("a thread's close is a line, not a post: only the board's visibility is checked", () => {
  assert.equal(boardSendRefusal({ path: "board.md", visibility: "team", to: "everyone", mailKind: "close", text: "" }), null);
  assert.match(boardSendRefusal({ path: "board.md", visibility: "private", to: "everyone", mailKind: "close", text: "" }), /Set it to team/);
  // Any other note is none of the board's business.
  assert.equal(boardSendRefusal({ path: "areas/x/mail/a.md", visibility: "private", to: "ops-bot", mailKind: "ask", text: "nora@example.test" }), null);
});

test("a post drops threads older than 30 days, and keeps a thread with a recent reply", () => {
  let text = "# Board\n";
  text = post(text, { at: iso(NOW - 40 * DAY), from: "ops-bot", app: "Claude", to: "everyone", text: "old news" });
  text = post(text, { at: iso(NOW - 35 * DAY), from: "keeper", app: "Claude", kind: "joined" });
  const opener = iso(NOW - 45 * DAY);
  text = post(text, { at: opener, from: "keeper", app: "Claude", to: "everyone", text: "long thread" });
  text = post(text, { at: iso(NOW - 2 * DAY), from: "ops-bot", app: "Claude", to: "everyone", text: "still going", replyTo: opener });
  text = post(text, { at: iso(NOW - DAY), from: "@nora", to: "everyone", text: "fresh" });
  const kept = withBoardPruned("board.md", text, NOW);
  const events = mail.parseMail(kept).events;
  assert.deepEqual(events.map((event) => event.kind === "mail" ? event.text : event.kind), ["joined", "long thread", "still going", "fresh"]);
  assert.ok(kept.startsWith("# Board\n"));
  // The same text on any other note is never touched.
  assert.equal(withBoardPruned("areas/x/mail/a.md", text, NOW), text);
  // And readers leave them out before the next post.
  assert.deepEqual(board.boardLive(mail.parseMail(text).events, NOW).filter((event) => event.kind === "mail").map((event) => event.text), ["long thread", "still going", "fresh"]);
});

const CARDS = new Map([
  ["ops-bot", { slug: "ops-bot", path: "areas/bots/nora/ops-bot/about.md", ownerFolder: "nora", props: { holder: "Ops Bot", bot: "ops" } }],
  ["keeper", { slug: "keeper", path: "areas/bots/kim/keeper/about.md", ownerFolder: "kim", props: { holder: "Keeper", bot: "keeper" } }],
  ["loner", { slug: "loner", path: "areas/bots/loner/about.md", ownerFolder: null, props: { holder: "Loner", bot: "loner" } }],
]);

function world({ readers = ["@nora", "@kim"] } = {}) {
  const notes = new Map();
  const told = [];
  let clock = NOW;
  const { sql } = durableSqlite();
  const rows = { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null), byPath: () => null };
  const inbox = botInbox(sql, { rows, now: () => clock });
  const bots = { cardOfMail: (name) => CARDS.get(name) ?? null, cardOf: (name) => CARDS.get(String(name).toLowerCase().replace(/\s+/g, "-")) ?? null };
  const watch = boardWatch(sql, {
    rows,
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: () => ({ props: [] }) },
    bots: () => bots,
    inbox: () => inbox,
    sees: (who) => readers.includes(who),
    areasRoot: () => "areas",
    tell: (message) => told.push(message),
    defer: () => {},
    now: () => clock,
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  return { told, inbox, save, tick: (ms) => (clock += ms) };
}

test("a mention reaches the bot's check-in and its webhook, once, in the post's thread", { skip }, () => {
  const { told, inbox, save } = world();
  const text = post("# Board\n", { at: iso(NOW - 60_000), from: "@nora", to: "everyone", text: "Deploy is green. @ops-bot please watch the 1 PM run" });
  save("b1", "board.md", text);
  assert.equal(told.length, 1);
  assert.equal(told[0].bot, "ops-bot");
  assert.equal(told[0].note, "board.md");
  assert.equal(told[0].from, "@nora");
  assert.equal(Object.keys(told[0]).includes("text"), false, "never the post's words");
  const items = inbox.check("ops-bot");
  assert.equal(items.length, 1);
  assert.equal(items[0].note, "board.md");
  assert.equal(items[0].kind, "board");
  assert.equal(items[0].ask, false);
  // A board post is an FYI: listed, never owed, so it is not counted as waiting, wakes no alarm, never escalates.
  assert.deepEqual(inbox.counts().filter((row) => row.bot === "ops-bot"), []);
  assert.deepEqual(inbox.unread(0), []);
  assert.equal(isOwedAsk({ kind: "board", note: "board.md", ask: 0, addressed: null }), false);
  // Saved again: nobody is told twice.
  save("b1", "board.md", `${text}\n`);
  assert.equal(told.length, 1);
});

test("every new post in one save is read, not only the newest", { skip }, () => {
  const { told, save } = world();
  let text = post("# Board\n", { at: iso(NOW - 120_000), from: "@nora", to: "everyone", text: "@ops-bot first" });
  text = post(text, { at: iso(NOW - 60_000), from: "@kim", to: "everyone", text: "@keeper second" });
  save("b1", "board.md", text);
  assert.deepEqual(told.map((each) => each.bot).sort(), ["keeper", "ops-bot"]);
});

test("a bot whose person can't read the board is never told", { skip }, () => {
  const { told, inbox, save } = world({ readers: ["@nora"] });
  save("b1", "board.md", post("# Board\n", { at: iso(NOW - 60_000), from: "@nora", to: "everyone", text: "@keeper and @ops-bot heads up" }));
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot"]);
  assert.equal(inbox.check("keeper").length, 0);
  // A bot with no person behind it has nobody whose reading it could borrow.
  save("b1", "board.md", post(post("# Board\n", { at: iso(NOW - 60_000), from: "@nora", to: "everyone", text: "@keeper and @ops-bot heads up" }), { at: iso(NOW - 30_000), from: "@nora", to: "everyone", text: "@loner too" }));
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot"]);
});

test("a person, Tex, the writer and any other note tell nobody here", { skip }, () => {
  const { told, save } = world();
  save("b1", "board.md", post("# Board\n", { at: iso(NOW - 60_000), from: "ops-bot", app: "Claude", to: "everyone", text: "@ops-bot @nora @tex done" }));
  assert.equal(told.length, 0);
  save("n2", "projects/plan.md", post("# Plan\n", { at: iso(NOW - 30_000), from: "@nora", to: "everyone", text: "@ops-bot look" }));
  assert.equal(told.length, 0);
});

test("the bot's reply in the thread answers its item; a board first seen tells only the last hour", { skip }, () => {
  const { told, inbox, save, tick } = world();
  const old = post("# Board\n", { at: iso(NOW - BOARD_FIRST_SEEN_FRESH_MS - 60_000), from: "@nora", to: "everyone", text: "@keeper old" });
  const asked = iso(NOW - 60_000);
  const text = post(old, { at: asked, from: "@nora", to: "everyone", text: "@ops-bot new" });
  save("b1", "board.md", text);
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot"]);
  assert.equal(inbox.check("ops-bot").length, 1);
  tick(60_000);
  // A line of its own in another thread answers nothing there (clear per thread, change 2).
  const elsewhere = post(text, { at: iso(NOW + 20_000), from: "ops-bot", app: "Claude", to: "everyone", text: "unrelated" });
  save("b1", "board.md", elsewhere);
  assert.equal(inbox.check("ops-bot").length, 1);
  save("b1", "board.md", post(elsewhere, { at: iso(NOW + 30_000), from: "ops-bot", app: "Claude", to: "everyone", text: "watching", replyTo: asked }));
  assert.equal(inbox.check("ops-bot").length, 0);
});
