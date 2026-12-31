// A line to a named bot reaches it even when it never wrote in the note (Hermes, 2026-12-04: a named ask to a bot that
// never wrote there reached nobody). Fake values only.
// Sabotage: drop the `add(line.to)` block in `mailRoute.js` `recipients` → "a named ask to a bot that never wrote" and
// "a named ask to a bot that never wrote in another bot's folder" fail. The case in its own folder (bots/bug-basher)
// is routed by that folder's holder whatever `recipients` does, so it passes either way; it is kept as the spec's case.
// A reply reaches the seat that asked (`src/workspaceStore/mailRoute.js`, `docs/decisions/note-mail.md`; Dev,
// 2026-11-28). Area mail is addressed to a position: when Muse, holding Operations, answered Grok Bot, holding Areas,
// in `areas/operations/mail/grok-bot.md`, only Operations' holder was told (Muse itself), so nobody was, and Muse's
// audit found twelve asks that looked unanswered. Fake values only.
//
// Sabotage: drop the `route.recipients` loop in `botMail.js` → "the reply reaches" fails; key `recipients` on the
// sender's name instead of `holderNow(seat)` → "a swapped seat's successor" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { areaRoutinesWatch } from "../src/workspaceStore/routinesWatch.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { noCard } from "./cardRead.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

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

const OPS_MAIL = "areas/operations/mail/grok-bot.md";
const GROWTH_MAIL = "areas/growth/mail/grok-bot.md";
const MUSE_MAIL = "bots/grok-bot/mail/muse.md";

function withMail(text, entry) {
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

/**
 * Areas (the root) is @kim's with Grok Bot as delegate; Operations is @kim's with Muse as delegate; Growth is @lee's
 * with no delegate. Grok Bot, Muse and Nova have cards.
 */
function world() {
  let clock = Date.parse("2026-11-28T05:00:00.000Z");
  const notes = new Map();
  const props = new Map([
    ["areas/about.md", { owner: "@kim", delegate: "Grok Bot" }],
    ["areas/operations/about.md", { owner: "@kim", delegate: "Muse" }],
    ["areas/growth/about.md", { owner: "@lee" }],
    ["bots/grok-bot/about.md", { bot: "grok", holder: "Grok Bot" }],
    ["bots/muse/about.md", { bot: "muse", holder: "Muse" }],
    ["bots/nova/about.md", { bot: "grok", holder: "Nova" }],
    ["bots/bug-basher/about.md", { bot: "bug-basher", holder: "Bug Basher" }],
    // A card in the older place, inside the Areas folder: never counted as a seat Grok Bot holds.
    ["areas/bots/grok-bot/about.md", { bot: "grok", holder: "Grok Bot" }],
  ]);
  const files = () => [...[...props.keys()].map((path) => ({ path })), ...[...notes].map(([noteId, note]) => ({ path: note.path, noteId }))];
  const rows = {
    filesUnder: (prefix) => files().filter((row) => row.path.startsWith(prefix)),
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null),
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const facts = {
    props: ({ paths }) => ({ served: true, props: paths.filter((path) => props.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props.get(path) }) })) }),
  };
  const sql = durableSql();
  const told = [];
  const routines = areaRoutinesWatch(sql, { rows, objects, facts, findAreasRoot: () => "areas", tell: () => ({ ok: false, status: 0 }), defer: (work) => work(), now: () => clock });
  const watch = botMailWatch(sql, { rows, objects, facts, routines, tell: (message) => told.push(message), defer: () => {}, now: () => clock });
  const ids = new Map();
  const openers = new Map(); // path → the first line's time: `reply` answers in that thread (agent mail v2 change 2)
  const send = (path, from, text, { to = "everyone", kind = "note", at, reply = false } = {}) => {
    if (at) clock = Date.parse(at);
    if (!ids.has(path)) ids.set(path, `n${ids.size + 1}`);
    const id = ids.get(path);
    const before = notes.get(id)?.text ?? `# Mail\n`;
    const now = new Date(clock).toISOString();
    if (!openers.has(path)) openers.set(path, now);
    const after = withMail(before, { kind: "mail", from, app: "Cursor", to, text, mailKind: kind, at: now, ...(reply ? { replyTo: openers.get(path) } : {}) });
    notes.set(id, { path, text: after });
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  const waiting = (bot) => routines.inbox.check(bot);
  // A note that is not mail saved with this front matter, as a task note is when its status moves.
  const save = (path, properties) => {
    if (!ids.has(path)) ids.set(path, `n${ids.size + 1}`);
    props.set(path, properties);
    notes.set(ids.get(path), { path, text: "# Task\n" });
    watch.noted(`notes/${ids.get(path)}.md`, { changed: true });
    watch.drain();
  };
  return { send, save, waiting, told, props, routines, seatOf: (bot) => watch.seatOf(bot), tick: (ms) => (clock += ms) };
}

test("the reply reaches the seat that asked, not only the folder's holder", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Net burn is $1,116. What's the top savings move?", { to: "muse" });
  assert.deepEqual(w.waiting("muse").map((item) => item.note), [OPS_MAIL], "Operations' holder hears the line");
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Please take these four to Nora for a yes.", { to: "grok-bot", kind: "ask", reply: true });
  const grok = w.waiting("grok-bot");
  assert.deepEqual(grok.map((item) => item.note), [OPS_MAIL], "Grok Bot, holding the asking seat, hears Muse's answer");
  assert.equal(grok[0].from, "muse");
  assert.equal(grok[0].ask, true, "an [ask] is kept as one");
  assert.ok(w.told.some((message) => message.bot === "grok-bot" && message.note === OPS_MAIL), "its webhook is called too");
  assert.deepEqual(w.waiting("muse"), [], "Muse's own line answered what waited for it");
});

test("a swapped seat's successor gets the reply, and the bot that left does not", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "What's the top savings move?");
  w.props.set("areas/about.md", { owner: "@kim", delegate: "Nova" });
  w.tick(60_000);
  // A reply to everyone is not owed to anyone (Seyi, 2026-12-04), so who is told is read off the webhooks it calls.
  const before = w.told.length;
  w.send(OPS_MAIL, "muse", "Cancel Devin Pro first.");
  const told = w.told.slice(before).map((message) => message.bot);
  assert.ok(told.includes("nova"), "the Areas seat's new holder hears it");
  assert.ok(!told.includes("grok-bot"), "the old holder does not");
});

// Billy held Product and wrote from that seat; when Steve Jobs took Product (2026-12-02), every line to Billy went to
// Steve Jobs (or to nobody, when Steve Jobs wrote it), and Billy's webhook went quiet for eight hours.
// Sabotage: drop the `line.to === sender` branch in `mailRoute.js` `recipients` → both tests below fail.
test("a line that names a bot reaches it after it left its seat, and the successor hears it too", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "What's the top savings move?");
  w.props.set("areas/about.md", { owner: "@kim", delegate: "Nova" });
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Grok Bot, can you take this to Nora?", { to: "grok-bot", kind: "ask" });
  assert.deepEqual(w.waiting("grok-bot").map((item) => item.note), [OPS_MAIL], "the named bot hears it");
  assert.equal(w.waiting("grok-bot")[0].ask, true);
  assert.ok(w.told.some((message) => message.bot === "grok-bot" && message.note === OPS_MAIL), "its webhook is called");
  assert.deepEqual(w.waiting("nova").map((item) => item.note), [OPS_MAIL], "the seat's new holder hears it too");
});

test("the successor's own line to the bot it replaced reaches that bot", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Kicking this off.");
  w.props.set("areas/about.md", { owner: "@kim", delegate: "Nova" });
  w.tick(60_000);
  w.send(OPS_MAIL, "nova", "I have the Areas seat now. Please hand me the open items.", { to: "grok-bot", kind: "ask" });
  assert.deepEqual(w.waiting("grok-bot").map((item) => item.note), [OPS_MAIL], "the bot that left hears the line to it");
  assert.deepEqual(w.waiting("nova"), [], "the writer is never told of its own line");
});

test("answering in the note clears the ask, and a later note keeps it an ask until then", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Status: net burn unchanged.", { to: "muse" });
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Take these four to Nora?", { to: "grok-bot", kind: "ask", reply: true });
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Also: exe.dev is cancelled.", { to: "grok-bot", reply: true });
  const counts = w.routines.state().inbox.find((row) => row.bot === "grok-bot");
  assert.deepEqual({ count: counts.count, asks: counts.asks }, { count: 1, asks: 1 }, "a plain note after an ask does not close it");
  w.tick(60_000);
  w.send(OPS_MAIL, "grok-bot", "Texted Nora the four.", { to: "muse", reply: true });
  assert.deepEqual(w.waiting("grok-bot"), [], "Grok Bot's answer in the ask's thread clears it");
  assert.deepEqual(w.waiting("muse").map((item) => item.note), [OPS_MAIL], "and Muse hears the answer");
});

test("a reply in an area a person holds with no delegate still reaches the bot that asked", { skip }, () => {
  const w = world();
  w.send(GROWTH_MAIL, "grok-bot", "Which channel do you want this week?", { kind: "ask" });
  assert.equal(w.told.length, 0, "no bot holds Growth, so nobody is told of the ask");
  w.tick(60_000);
  w.send(GROWTH_MAIL, "@lee", "Invites.", { to: "grok-bot" });
  assert.deepEqual(w.waiting("grok-bot").map((item) => item.note), [GROWTH_MAIL]);
});

test("a reply in a bot's own mail folder reaches its correspondent", { skip }, () => {
  const w = world();
  w.send(MUSE_MAIL, "muse", "Can you take the four cuts to Nora?", { to: "grok-bot", kind: "ask" });
  assert.deepEqual(w.waiting("grok-bot").map((item) => item.note), [MUSE_MAIL], "the folder's bot hears it, as before");
  w.tick(60_000);
  w.send(MUSE_MAIL, "grok-bot", "Done, he said yes to two.", { to: "muse", reply: true });
  assert.deepEqual(w.waiting("muse").map((item) => item.note), [MUSE_MAIL], "Muse hears the answer in Grok Bot's folder");
  assert.deepEqual(w.waiting("grok-bot"), []);
});

test("a named ask to a bot that never wrote in an area's note reaches that bot", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Nova, can you take the Convex cut?", { to: "nova", kind: "ask" });
  const nova = w.waiting("nova");
  assert.deepEqual(nova.map((item) => item.note), [OPS_MAIL], "Nova hears the ask it was named in, though it never wrote here");
  assert.equal(nova[0].ask, true, "an [ask] is kept as one");
  assert.ok(w.told.some((message) => message.bot === "nova" && message.note === OPS_MAIL), "its webhook is called");
});

test("a named ask to a bot that never wrote in its own folder reaches it", { skip }, () => {
  const w = world();
  w.send("bots/bug-basher/mail/hermes-x.md", "muse", "Bug Basher, can you reproduce this?", { to: "bug-basher", kind: "ask" });
  const bug = w.waiting("bug-basher");
  assert.deepEqual(bug.map((item) => item.note), ["bots/bug-basher/mail/hermes-x.md"]);
  assert.equal(bug[0].ask, true);
});

test("a named ask to a bot that never wrote in another bot's folder reaches it", { skip }, () => {
  // Grok Bot's folder: its holder is Grok Bot, and Muse names Bug Basher, which never wrote in that note.
  const w = world();
  w.send(MUSE_MAIL, "muse", "Bug Basher, can you take the repro?", { to: "bug-basher", kind: "ask" });
  assert.deepEqual(w.waiting("bug-basher").map((item) => item.note), [MUSE_MAIL]);
  assert.equal(w.waiting("bug-basher")[0].ask, true);
});

test("a line to a name that is no bot reaches nobody new", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Kicking this off.");
  w.send(OPS_MAIL, "muse", "Typo-name, please look.", { to: "typo-name", kind: "ask" });
  assert.deepEqual(w.waiting("typo-name"), [], "a name with no card here is no one to tell");
  assert.ok(!w.told.some((message) => message.bot === "typo-name"));
});

test("a line to one name reaches only that name, and a person is never routed to", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Kicking this off.");
  w.tick(60_000);
  w.send(OPS_MAIL, "@kim", "Adding a thought.");
  w.tick(60_000);
  w.send(OPS_MAIL, "nova", "I can help with the Convex cut.");
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Nova, please take it.", { to: "nova" });
  assert.deepEqual(w.waiting("nova").map((item) => item.note), [OPS_MAIL], "the named bot hears it");
  assert.ok(w.waiting("grok-bot").every((item) => item.from !== "muse"), "a bot it was not addressed to does not");
});

test("a check-in says which waiting lines are asks, and where to answer", { skip }, async () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "What's the top move?", { to: "muse" });
  w.tick(60_000);
  w.send(OPS_MAIL, "muse", "Take these four to Nora?", { to: "grok-bot", kind: "ask" });
  const store = { treeFacts: noCard, objectBots: { check: async (bot) => ({ previousAt: Date.now(), items: w.routines.inbox.check(bot) }) } };
  const answer = await botCheckAnswer(store, "Grok Bot", null, Date.now(), async () => [{ bot: "Grok Bot", name: "grok-bot" }]);
  const text = answer.content[0].text;
  assert.match(text, /- ask \(answer or close it\) from muse/);
  assert.match(text, new RegExp(OPS_MAIL));
  assert.match(text, /Answer each ask you owe in its thread/);
  assert.doesNotMatch(text, /four to Nora/, "never the message's words");
});

// One note per pair of seats (`mail/boundBot.js` `seatNoteOf`): the object says which one area each bot holds, and a
// reply in the note named for the asking seat reaches whoever holds that seat now.
test("the object names the one area a bot holds, and a seat's note routes to its holder now", { skip }, () => {
  const w = world();
  assert.equal(w.seatOf("grok-bot"), "areas");
  assert.equal(w.seatOf("muse"), "areas/operations");
  assert.equal(w.seatOf("nova"), null, "a bot holding no area has no seat");
  const SEAT_NOTE = "areas/operations/mail/areas.md";
  w.send(SEAT_NOTE, "grok-bot", "What's the top savings move?", { to: "nova" });
  w.props.set("areas/about.md", { owner: "@kim", delegate: "Nova" });
  assert.equal(w.seatOf("nova"), "areas", "the successor holds the seat");
  w.tick(60_000);
  w.send(SEAT_NOTE, "muse", "Cancel Devin Pro first.", { to: "grok-bot", reply: true });
  assert.deepEqual(w.waiting("nova").map((item) => item.note), [SEAT_NOTE], "the successor hears the reply in the seat's note");
});

// Work done closes an ask (`src/workspaceStore/askUntil.js`): an [ask] that links a task note stops waiting once that
// note is saved finished. Sabotage: drop `until.changed` from `botMail.js` → this fails.
test("an ask that links a task closes when the task is saved done, not while it is open", { skip }, () => {
  const w = world();
  w.save("projects/savings/cancel-devin.md", { status: "doing" });
  w.send(OPS_MAIL, "grok-bot", "Can you cancel Devin Pro? Tracked in [[projects/savings/cancel-devin]].", { to: "muse", kind: "ask" });
  assert.equal(w.waiting("muse")[0]?.ask, true, "Muse owes an answer");
  w.save("projects/savings/cancel-devin.md", { status: "doing", note: "half way" });
  assert.equal(w.waiting("muse")[0]?.ask, true, "a task still open keeps the ask");
  w.tick(60_000);
  w.save("projects/savings/cancel-devin.md", { status: "done" });
  assert.deepEqual(w.waiting("muse"), [], "the finished task closed the ask");
});

test("a finished task closes only the ask, and later mail in the note still waits as mail", { skip }, () => {
  const w = world();
  w.send(OPS_MAIL, "grok-bot", "Ship it: https://context.lc/note/@supa/projects/savings/ship.md", { to: "muse", kind: "ask" });
  w.tick(60_000);
  w.send(OPS_MAIL, "grok-bot", "Also, FYI: burn is down.", { to: "muse" });
  w.save("projects/savings/ship.md", { status: "Shipped" });
  // The newer line is to Muse by name, so it still waits as mail; the closed ask is no longer an ask on its row.
  const left = w.waiting("muse");
  assert.equal(left.length, 1, "the newer line still waits");
  assert.equal(left[0].kind, "mail");
});

test("linkedNotes finds note links, never web links, files or mail", async () => {
  const { linkedNotes, finished } = await import("../src/workspaceStore/askUntil.js");
  assert.deepEqual(linkedNotes("see [[a/b|B]], [c](c/d.md), https://context.lc/note/@supa/e/f.md and https://github.com/x/y/pull/1"), ["a/b.md", "c/d.md", "e/f.md"]);
  assert.deepEqual(linkedNotes("[[areas/ops/mail/grok-bot.md]] [x](https://example.com/a) [[../up]] [[pic.png]]"), []);
  assert.equal(finished(JSON.stringify({ properties: { status: "Done " } })), true);
  assert.equal(finished(JSON.stringify({ properties: { status: "to do" } })), false);
  assert.equal(finished("not json"), false);
});
