// The obligation log (SUPA-255, `src/workspaceStore/obligationLog.js`): every obligation's opened, fulfilled, cleared,
// reassigned and stale events per bot, and a 24h/7d summary that must match a hand count. Fake values only.
//
// Sabotage: drop the `openRow(id) !== null` check in `opened` and make its insert `INSERT OR REPLACE` → "an ask in
// both the queue and ws_obligations" fails (opened twice); drop the `DELETE FROM ws_obligation_open` in `close` →
// "a prune never marks a fulfilled ask stale" fails; drop the `log.opened` in `obligations.js` `open` → "a reopen" fails; drop `logLeft("stale", ...)` in
// `botInbox.js` `prune` → "an ask the queue drops unanswered is stale" fails; drop the `holderOf` branch of `who` →
// the hand count fails (the review counts under its position, not its bot); drop `log.reassigned` in `handBack` →
// "handed back" fails.
// Sabotage, one bot's summary (each applied, run, "reads its rows alone" failing, reverted): `bot = ?` made `bot <> ?`;
// `at >= ?` made `at > ?`; `own` made always false; `own` made `bot !== null`; `paths.has(noteId)` made always false.
// Sabotage, where a note is now (each applied, run, "by where it is now" failing, reverted): every note given the first
// remembered path; `row.source_path` used ahead of `pathNow`.
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import test from "node:test";
import assert from "node:assert/strict";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;
const { obligationLog, serveObligationLog, OBLIGATION_KINDS } = await import("../src/workspaceStore/obligationLog.js");
const { obligations, ROLE_MAIL_DUE_MS } = await import("../src/workspaceStore/obligations.js");
const { botInbox, BOT_INBOX_KEPT_MS } = await import("../src/workspaceStore/botInbox.js");
const { lifecycleAsksWatch } = await import("../src/projects/object/lifecycleAsks.js");
const { projectHolders } = await import("../src/projects/object/projectHolders.js");

const NOW = Date.parse("2026-12-18T15:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const HEAD = "id,step,type,owner,approvers,due,state,by,at,link,approved";

const CARDS = new Map([
  ["ada-bot", { slug: "ada-bot", path: "bots/ada/ada-bot/about.md", ownerFolder: "ada", props: { holder: "Ada Bot" } }],
  ["kit-bot", { slug: "kit-bot", path: "bots/ada/kit-bot/about.md", ownerFolder: "ada", props: { holder: "Kit Bot" } }],
]);
const bots = {
  cardOfMail: (mail) => CARDS.get(mail) ?? null,
  cardOf: (name) => [...CARDS.values()].find((card) => card.props.holder.toLowerCase() === String(name).toLowerCase()) ?? null,
};

function world() {
  const { sql } = durableSqlite();
  let clock = NOW;
  const now = () => clock;
  const paths = new Map();
  const properties = new Map();
  const rows = {
    byNoteId: (id) => (paths.has(id) ? { path: paths.get(id) } : null),
    byPath: (path) => {
      const found = [...paths].find(([, p]) => p === path);
      return found ? { noteId: found[0], path } : null;
    },
    filesUnder: () => [],
  };
  const facts = {
    props: ({ paths: wanted }) => ({ props: wanted.filter((path) => properties.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: properties.get(path) }) })) }),
  };
  const note = (id, path) => (paths.set(id, path), { noteId: id, note: path });
  const inbox = botInbox(sql, { rows, now });
  const owed = obligations(sql);
  const log = obligationLog(sql, { now });
  const lifecycle = lifecycleAsksWatch(appDb(sql), { rows, ...objectPeople({ facts, rows, bots: () => bots, areasRoot: () => "areas" }), inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", now });
  const holders = projectHolders(appDb(sql), { props: objectPeople({ facts }).props, nameOf: (name) => (bots.cardOf(name) ? bots.cardOf(name).slug : null), now });
  return { sql, rows, inbox, owed, log, lifecycle, holders, note, properties, now, tick: (ms) => (clock += ms), set: (at) => (clock = at) };
}

const events = (sql) => sql.exec("SELECT * FROM ws_obligation_events ORDER BY seq").toArray();
const holderOf = (position) => (position === "pos-ops" ? "ada-bot" : null);

test("every kind of obligation, and one ask held in both the queue and ws_obligations, matches a hand count", { skip }, () => {
  const w = world();
  // mail: a line to one bot, answered in its thread.
  const mailNote = w.note("n-mail", "areas/ops/mail/ada-bot.md");
  w.inbox.add({ bot: "ada-bot", ...mailNote, kind: "mail", addressed: "one", ask: true, thread: "t1", from: "kit-bot", at: w.tick(HOUR) });
  w.inbox.clear("ada-bot", mailNote, w.tick(HOUR), { thread: "t1" });
  // Both: a bot-to-bot ask is a queue row and a ws_obligations row with the same id; opened once, fulfilled once.
  const pair = w.note("n-pair", "inbox/mail/direct/kit-bot--ada-bot.md");
  w.owed.open({ source: "mail", noteId: "n-pair", thread: "t2", owedBy: "ada-bot", at: w.tick(HOUR) });
  w.inbox.add({ bot: "ada-bot", ...pair, kind: "mail", addressed: "one", ask: true, thread: "t2", from: "kit-bot", at: w.now() });
  w.inbox.clear("ada-bot", pair, w.tick(HOUR), { thread: "t2" });
  assert.deepEqual(w.owed.receipt({ source: "mail", noteId: "n-pair", thread: "t2", by: "ada-bot", kind: "reply", at: w.now() }).length, 1);
  // role_mail: mail to a position the bot holds, answered by it.
  w.note("n-role", "inbox/mail/direct/pos-x--pos-ops.md");
  w.owed.open({ source: "mail", noteId: "n-role", thread: "t3", position: "pos-ops", owedBy: "ada-bot", at: w.tick(HOUR) });
  w.owed.receipt({ source: "mail", noteId: "n-role", thread: "t3", by: "ada-bot", kind: "reply", at: w.tick(HOUR) });
  // comment: a comment tagging the bot, closed won't-reply.
  const commented = w.note("n-comment", "projects/alpha/brief.md");
  w.inbox.add({ bot: "ada-bot", ...commented, kind: "comment", thread: "c1", at: w.tick(HOUR) });
  w.inbox.close("ada-bot", commented);
  // doc: an ask in a note's body, opened in both, resolved when it left the note.
  const doc = w.note("n-doc", "projects/alpha/plan.md");
  w.owed.open({ source: "comment", noteId: "n-doc", thread: "k1", owedBy: "ada-bot", at: w.tick(HOUR) });
  w.inbox.add({ bot: "ada-bot", ...doc, kind: "doc", ask: true, addressed: "one", thread: null, threadKey: "k1", at: w.now() });
  w.inbox.dropDoc("ada-bot", doc, "k1");
  w.owed.receipt({ source: "comment", noteId: "n-doc", thread: "k1", by: "note", kind: "resolve", at: w.now() });
  // review: owed by a position, read as the bot holding it; a decision fulfills it.
  w.note("n-review", "organization/reviews/r1.md");
  w.owed.open({ source: "review", noteId: "n-review", thread: "v1", position: "pos-ops", owedBy: "pos-ops", at: w.tick(HOUR) });
  w.owed.receipt({ source: "review", noteId: "n-review", thread: "v1", by: "pos-ops", kind: "decide", at: w.tick(HOUR) });
  // lifecycle: the brief's owner fulfills it when the sheet moves on; the next step goes to the other bot.
  const sheet = w.note("n-sheet", "projects/alpha/lifecycle.csv");
  w.lifecycle.saved({ path: sheet.note, text: `${HEAD}\nbrief,Write the brief,blocking,Ada Bot,,,active,,,,\n` });
  w.tick(HOUR);
  w.lifecycle.saved({ path: sheet.note, text: `${HEAD}\nbrief,Write the brief,blocking,Ada Bot,,,done,Ada Bot,2026-12-18,,\ncode,Code complete,blocking,Kit Bot,,,active,,,,\n` });
  // project_assignee: handed from Ada Bot to Kit Bot.
  w.note("n-about", "projects/alpha/about.md");
  w.properties.set("projects/alpha/about.md", { status: "to do", assignee: "Ada Bot" });
  assert.deepEqual(w.holders.saved("projects/alpha/about.md", "n-about"), { from: null, to: "ada-bot", finished: false });
  w.tick(HOUR);
  w.properties.set("projects/alpha/about.md", { status: "to do", assignee: "Kit Bot" });
  assert.deepEqual(w.holders.saved("projects/alpha/about.md", "n-about"), { from: "ada-bot", to: "kit-bot", finished: false });
  // routine: still open.
  const routine = w.note("n-routine", "areas/ops/routines.md");
  w.inbox.add({ bot: "ada-bot", ...routine, kind: "routine", area: "areas/ops", at: w.tick(HOUR) });

  const read = w.log.summary({ window: "24h", at: w.now(), holderOf, pathOf: (id) => w.rows.byNoteId(id)?.path ?? null });
  assert.equal(read.served, true);
  const ada = read.bots.find((each) => each.bot === "ada-bot");
  // Hand count: opened mail, pair, role, comment, doc, review, lifecycle, project, routine = 9;
  // fulfilled mail, pair, role, review, lifecycle, project = 6; cleared comment, doc = 2; open: the routine.
  assert.equal(ada.opened, 9);
  assert.equal(ada.fulfilled, 6);
  assert.equal(ada.cleared, 2);
  assert.equal(ada.stale, 0);
  assert.equal(ada.open_backlog, 1);
  assert.deepEqual(ada.kinds, { mail: 2, role_mail: 1, comment: 1, doc: 1, review: 1, lifecycle: 1, project_assignee: 1, routine: 1 });
  assert.deepEqual(Object.keys(ada.kinds).sort(), [...OBLIGATION_KINDS].sort());
  assert.deepEqual(ada.positions, ["pos-ops"]);
  assert.equal(ada.median_ms, HOUR);
  assert.ok(ada.p95_ms >= ada.median_ms);
  const kit = read.bots.find((each) => each.bot === "kit-bot");
  assert.equal(kit.opened, 2, "the next lifecycle step and the project hand-off");
  assert.equal(kit.open_backlog, 2);
  // The pair ask: one opened, one fulfilled, whichever path closed it.
  const pairId = events(w.sql).filter((row) => row.note_id === "n-pair");
  assert.deepEqual(pairId.map((row) => row.event), ["opened", "fulfilled"]);
  // Never a word of a message: only ids, names, paths, kinds and times.
  for (const row of events(w.sql)) assert.deepEqual(Object.keys(row).sort(), ["at", "bot", "by", "duration_ms", "event", "note_id", "obligation_id", "obligation_kind", "opened_at", "outcome", "position", "seq", "source_path", "to_bot"]);
});

test("a fulfilled row outlives its queue row and its ws_obligations row, and a reopen adds a new opening", { skip }, () => {
  const w = world();
  w.note("n-a", "inbox/mail/direct/a--b.md");
  w.owed.open({ source: "mail", noteId: "n-a", thread: "t", owedBy: "ada-bot", at: w.tick(HOUR) });
  w.owed.receipt({ source: "mail", noteId: "n-a", thread: "t", by: "ada-bot", kind: "reply", at: w.tick(HOUR) });
  w.owed.open({ source: "mail", noteId: "n-a", thread: "t", owedBy: "ada-bot", at: w.tick(HOUR) });
  assert.deepEqual(events(w.sql).map((row) => row.event), ["opened", "fulfilled", "opened"]);
  w.tick(40 * 24 * HOUR);
  w.owed.receipt({ source: "mail", noteId: "n-a", thread: "t", by: "ada-bot", kind: "reply", at: w.now() });
  w.owed.prune(w.now() + 31 * 24 * HOUR);
  assert.equal(w.sql.exec("SELECT COUNT(*) AS n FROM ws_obligations").toArray()[0].n, 0, "ws_obligations forgot it");
  assert.deepEqual(events(w.sql).map((row) => row.event), ["opened", "fulfilled", "opened", "fulfilled"], "the log did not");
});

test("an ask the queue drops unanswered is stale; a prune never marks a fulfilled ask stale", { skip }, () => {
  const w = world();
  const a = w.note("n-a", "areas/ops/mail/ada-bot.md");
  const b = w.note("n-b", "areas/ops/mail/ada-bot-2.md");
  w.inbox.add({ bot: "ada-bot", ...a, kind: "mail", addressed: "one", ask: true, thread: "t1", at: w.now() });
  w.inbox.add({ bot: "ada-bot", ...b, kind: "mail", addressed: "one", ask: true, thread: "t2", at: w.now() });
  w.inbox.clear("ada-bot", b, w.tick(HOUR), { thread: "t2" });
  // Held in both: answered through ws_obligations while its queue row stays, then the queue drops that row.
  const c = w.note("n-c", "inbox/mail/direct/kit-bot--ada-bot.md");
  w.owed.open({ source: "mail", noteId: "n-c", thread: "t3", owedBy: "ada-bot", at: w.now() });
  w.inbox.add({ bot: "ada-bot", ...c, kind: "mail", addressed: "one", ask: true, thread: "t3", at: w.now() });
  w.owed.receipt({ source: "mail", noteId: "n-c", thread: "t3", by: "ada-bot", kind: "reply", at: w.tick(HOUR) });
  w.tick(BOT_INBOX_KEPT_MS + HOUR);
  w.inbox.check("ada-bot", () => true, w.now());
  w.inbox.check("ada-bot", () => true, w.now());
  const byNote = (id) => events(w.sql).filter((row) => row.note_id === id).map((row) => row.event);
  assert.deepEqual(byNote("n-a"), ["opened", "stale"]);
  assert.deepEqual(byNote("n-b"), ["opened", "fulfilled"]);
  assert.deepEqual(byNote("n-c"), ["opened", "fulfilled"], "never stale once fulfilled");
  assert.equal(w.sql.exec("SELECT COUNT(*) AS n FROM ws_bot_asks").toArray()[0].n, 0, "the queue did drop it");
});

test("an assistant's obligation handed back is reassigned to its person, who owes it from then", { skip }, () => {
  const w = world();
  w.note("n-r", "inbox/mail/direct/x--chief.md");
  w.owed.open({ source: "mail", noteId: "n-r", thread: "t", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: w.now(), due: w.now() + ROLE_MAIL_DUE_MS });
  w.owed.handBack(w.now() + ROLE_MAIL_DUE_MS + 1);
  const rows = events(w.sql);
  assert.deepEqual(rows.map((row) => [row.event, row.bot, row.to_bot]), [["opened", "aide", null], ["reassigned", "aide", "user-chief"], ["opened", "user-chief", null]]);
});

test("summary: only notes the reader may open are counted, and the stall flags", { skip }, () => {
  const w = world();
  const { log } = w;
  const open = (id, bot, path, at) => log.opened({ id, kind: "mail", bot, noteId: id, path, at });
  // busy-bot: a big, old backlog and nothing fulfilled; ok-bot and fine-bot answer.
  for (let i = 0; i < 6; i += 1) open(`busy-${i}`, "busy-bot", "areas/ops/mail.md", NOW - 30 * HOUR);
  open("ok-1", "ok-bot", "areas/ops/mail.md", NOW - 2 * HOUR);
  log.fulfilled({ id: "ok-1", at: NOW - HOUR });
  open("ok-2", "ok-bot", "areas/ops/mail.md", NOW - HOUR);
  open("fine-1", "fine-bot", "areas/ops/mail.md", NOW - 2 * HOUR);
  log.fulfilled({ id: "fine-1", at: NOW - HOUR });
  open("hidden", "ok-bot", "private/secret.md", NOW - HOUR);
  const read = log.summary({ window: "24h", at: NOW, sees: (path) => !path.startsWith("private/") });
  const by = new Map(read.bots.map((each) => [each.bot, each]));
  assert.deepEqual(by.get("busy-bot").flags, ["stalled", "silent", "overloaded"]);
  assert.equal(by.get("busy-bot").opened, 0, "opened before the window");
  assert.equal(by.get("busy-bot").open_backlog, 6);
  assert.equal(by.get("ok-bot").open_backlog, 1, "the private note is not counted");
  assert.deepEqual(by.get("ok-bot").flags, []);
  assert.equal(log.summary({ window: "7d", at: NOW }).bots.find((each) => each.bot === "busy-bot").opened, 6);
  assert.equal(log.summary({ window: "1y" }).served, false);
  // The op: a reader's judge, and a position read as the bot holding it.
  const store = { sql: w.sql, rows: { byNoteId: () => null } };
  const served = serveObligationLog(store, { window: "24h", bot: "ok-bot" }, { sees: ({ path }) => !path.startsWith("private/") }, { now: NOW });
  assert.deepEqual(served.bots.map((each) => [each.bot, each.open_backlog]), [["ok-bot", 1]]);
  assert.deepEqual(serveObligationLog(store, { window: "30d" }, { sees: () => true }), { served: true, error: "bad_window" });
});

test("one bot's summary reads its rows alone, looks each note up once, and says what reading every bot's says", { skip }, () => {
  const { sql } = durableSqlite();
  const log = obligationLog(sql, { now: () => NOW });
  const names = ["ada-bot", "kit-bot", "pos-ops", "@ada"];
  const notes = new Map(Array.from({ length: 9 }, (_, index) => [`n-${index}`, index === 0 ? null : `${index % 3 === 0 ? "private" : "areas"}/note-${index}.md`]));
  // A fixed spread of ages, on and around both windows' edges, across bots, kinds, positions and notes (one gone).
  for (let index = 0; index < 240; index++) {
    const age = [0, 1, 23 * HOUR, 24 * HOUR, 24 * HOUR + 1, 7 * 24 * HOUR, 8 * 24 * HOUR][index % 7];
    const id = `o-${index}`;
    const at = NOW - age;
    const noteId = `n-${index % 9}`;
    log.opened({ id, kind: OBLIGATION_KINDS[index % OBLIGATION_KINDS.length], bot: names[index % 4], position: index % 5 === 0 ? "pos-ops" : null, noteId, path: `areas/kept-${index % 9}.md`, at });
    if (index % 3 === 0) log.fulfilled({ id, at: Math.min(NOW, at + (index % 11) * HOUR) });
    if (index % 7 === 1) log.cleared({ id, at });
  }
  const asked = [];
  const { exec } = sql;
  sql.exec = (query, ...binds) => (asked.push([query, binds]), exec.call(sql, query, ...binds));
  let looked = [];
  const pathOf = (noteId) => (looked.push(noteId), notes.get(noteId));
  const sees = (path) => !path.startsWith("private/");
  let counted = 0;
  for (const window of ["24h", "7d"]) {
    for (const bot of [...names, "nobody"]) {
      // Naming a holder for positions, even none, reads every bot's rows: the way it was read before.
      const { bots: before } = log.summary({ window, bot, at: NOW, sees, pathOf, holderOf: () => null });
      asked.length = 0;
      looked = [];
      const { bots: after } = log.summary({ window, bot, at: NOW, sees, pathOf });
      assert.deepEqual(after, before, `${window} ${bot}`);
      counted += after[0]?.opened ?? 0;
      const read = asked.filter(([query]) => /FROM ws_obligation_(events|open)\b/.test(query));
      assert.equal(read.length, 2);
      for (const [query, binds] of read) assert.ok(/WHERE bot = \?/.test(query) && binds[0] === bot, query);
      assert.equal(new Set(looked).size, looked.length, "no note is looked up twice");
    }
  }
  assert.ok(counted > 100, "the spread has openings to count");
  // A review waiting on a position is its holder's only where the holder is known, so that read still takes every row.
  asked.length = 0;
  const held = log.summary({ window: "7d", bot: "ada-bot", at: NOW, sees, pathOf, holderOf }).bots[0];
  assert.ok(!asked.some(([query]) => /FROM ws_obligation_events WHERE bot = \?/.test(query)), "counted over everyone's rows, held between asks (`recentEvents.js`)");
  assert.ok(held.opened > log.summary({ window: "7d", bot: "ada-bot", at: NOW, sees, pathOf }).bots[0].opened);
});

test("one bot's summary counts each note by where it is now, matching a hand count", { skip }, () => {
  const { sql } = durableSqlite();
  const log = obligationLog(sql, { now: () => NOW });
  // Where each note is now. `moved-in` and `moved-out` changed sides since their rows were kept; `gone` has no path now.
  const notes = new Map([["open", "areas/open.md"], ["hidden", "private/hidden.md"], ["moved-in", "areas/in.md"], ["moved-out", "private/out.md"]]);
  const add = (id, noteId, path, done = false) => {
    log.opened({ id, kind: "mail", bot: "ada-bot", noteId, path, at: NOW - 3 * HOUR });
    if (done) log.fulfilled({ id, at: NOW - HOUR });
  };
  add("a", "open", "areas/open.md", true); // counted
  add("b", "open", "areas/open.md"); // counted, still open
  add("c", "hidden", "private/hidden.md", true); // hidden
  add("d", "hidden", "private/hidden.md"); // hidden
  add("e", "moved-in", "private/in.md"); // counted, still open: readable now
  add("f", "moved-out", "areas/out.md", true); // hidden now
  add("g", "gone", "areas/gone.md", true); // counted, by the path kept
  const { bots } = log.summary({ bot: "ada-bot", at: NOW, sees: (path) => !path.startsWith("private/"), pathOf: (noteId) => notes.get(noteId) ?? null });
  assert.equal(bots.length, 1);
  // a, b, e and g opened; a and g answered; b and e still open.
  const { opened, fulfilled, open_backlog } = bots[0];
  assert.deepEqual({ opened, fulfilled, open_backlog }, { opened: 4, fulfilled: 2, open_backlog: 2 });
});

test("overloaded by time needs a median over an hour, so seconds never read as overload", { skip }, () => {
  const w = world();
  const { log } = w;
  const done = (id, bot, took) => {
    log.opened({ id, kind: "mail", bot, noteId: id, path: "areas/ops/mail.md", at: NOW - 5 * HOUR });
    log.fulfilled({ id, at: NOW - 5 * HOUR + took });
  };
  // The PR #1021 preview: a holder handed on after 4 seconds read as overloaded beside one handed on after 1.
  done("q-1", "quick-bot", 1000);
  done("s-1", "steady-bot", 4000);
  done("m-1", "mid-bot", 40 * 60 * 1000);
  done("l-1", "slow-bot", 3 * HOUR);
  const by = new Map(log.summary({ window: "24h", at: NOW }).bots.map((each) => [each.bot, each.flags]));
  assert.deepEqual(by.get("steady-bot"), [], "4 seconds is not overload");
  assert.deepEqual(by.get("mid-bot"), [], "under an hour is not overload");
  assert.deepEqual(by.get("slow-bot"), ["overloaded"], "3 hours against a 20-minute median is");
});

test("orient: the check-in line and the about obligations answer", async () => {
  const { fulfillmentLine, ownedLines } = await import("../src/orient/botCheck.js");
  const { obligationsAnswer, obligationRows } = await import("../src/orient/obligationsAnswer.js");
  assert.equal(fulfillmentLine({}), null, "an older object says nothing");
  assert.equal(fulfillmentLine({ fulfillment: { opened: 3, fulfilled: 2, open: 1, flags: ["stalled", "<b>"] } }), "Your last 24h: 2 obligations fulfilled, 3 opened, 1 still open; flags: stalled.");
  assert.deepEqual(ownedLines({ fulfillment: { opened: 0, fulfilled: 0, open: 0, flags: [] } }), ["Your last 24h: 0 obligations fulfilled, 0 opened, 0 still open."]);
  const row = { bot: "ada-bot", positions: ["pos-1", "pos-2"], opened: 2, fulfilled: 1, cleared: 0, reassigned: 0, stale: 0, open_backlog: 1, oldest_open_ms: 90 * 60 * 1000, median_ms: 60000, p95_ms: null, flags: ["silent"] };
  assert.deepEqual(obligationRows({ bots: [row] }), ["bot,positions,opened,fulfilled,cleared,reassigned,stale,open,oldest_open,median,p95,flags", "ada-bot,pos-1 pos-2,2,1,0,0,0,1,1.5h,1m,-,silent"]);
  const asked = [];
  const text = await obligationsAnswer({ obligationLog: async (args) => (asked.push(args.window), { bots: [row] }) });
  assert.deepEqual(asked.sort(), ["24h", "7d"]);
  assert.match(text, /## Last 24 hours\n\n```csv\nbot,positions/);
  assert.match(await obligationsAnswer({ obligationLog: async () => null }), /isn't available/);
  assert.match(await obligationsAnswer(undefined), /isn't available/);
});
