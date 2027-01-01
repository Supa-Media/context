// Lifecycle asks, part 2: waiting_on, bootstrap, stale and close rules, and the sender of a step ask (`packages/projects/object/lifecycleAsks.js`).
// Split from lifecycleAsks.test.mjs to stay under the 700-line review threshold. Same fake values and helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { currentSteps, waitsOn, lifecycleAsksWatch, unblockNote, lifecycleSteps, noInboxWords, projectOfLifecycle } from "../src/projects/objectRules.js";
import { shortWords } from "../src/workspaceStore/shortWords.js";
import { SHEETS_INDEX } from "../src/workspaceStore/rows.js";
import { botInbox, BOT_INBOX_KEPT_MS, MAX_PER_BOT } from "../src/workspaceStore/botInbox.js";
import { askStates, LOOP_LIMIT_MS, withAskStates } from "../src/workspaceStore/askStates.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { pinnedWords } from "../src/tools/notes/mailClose.js";
import { readDeclared } from "../../../packages/sdk/sheets.js";
import { sheetCatalog } from "../src/apps/sheetCatalog.js";
import { noCard } from "./cardRead.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

// Tue Dec 8 2026, 11:00 PM ET.
const NOW = Date.parse("2026-12-09T04:00:00.000Z");
const HEAD = "id,step,type,owner,approvers,due,state,by,at,link,approved";
const SHEET = "projects/inbox-steps/lifecycle.csv";
const LIFECYCLE = sheetCatalog.of(SHEET).sheet;

const CARDS = new Map([
  ["workhorse", { slug: "workhorse", path: "bots/ada/workhorse/about.md", ownerFolder: "ada", props: { holder: "Workhorse" } }],
  ["steve-jobs", { slug: "steve-jobs", path: "bots/ada/steve-jobs/about.md", ownerFolder: "ada", props: { holder: "Steve Jobs" } }],
  ["urkel", { slug: "urkel", path: "bots/ada/urkel/about.md", ownerFolder: "ada", props: { holder: "Urkel" } }],
  ["grok-bot", { slug: "grok-bot", path: "bots/ada/grok-bot/about.md", ownerFolder: "ada", props: { holder: "Grok Bot" } }],
  ["billy", { slug: "billy", path: "bots/kim/billy/about.md", ownerFolder: "kim", props: { holder: "Billy" } }],
]);
const bots = {
  cardOfMail: (mail) => CARDS.get(mail) ?? null,
  cardOf: (name) => [...CARDS.values()].find((card) => card.props.holder.toLowerCase() === String(name).toLowerCase()) ?? null,
};
const PEOPLE = new Map([
  ["areas/people/ada.md", { kind: "person", delegate: "Grok Bot" }],
  ["areas/people/kim.md", { kind: "person", delegate: "Billy", aka: "Kimberly" }],
]);

function world({ runner = {}, pinned = false, waitingOn = false, holderOf } = {}) {
  const { sql, transact } = durableSqlite();
  let clock = NOW;
  sql.exec("CREATE TABLE ws_rows (id TEXT, note_id TEXT, path TEXT, kind TEXT, etag TEXT, gone INTEGER NOT NULL DEFAULT 0)");
  sql.exec(SHEETS_INDEX);
  const files = new Map();
  const rows = {
    byPath: (path) => {
      const row = sql.exec("SELECT note_id, etag FROM ws_rows WHERE path = ? AND gone = 0", path).toArray()[0];
      return row ? { noteId: row.note_id, path, etag: row.etag } : null;
    },
    byNoteId: (id) => {
      const row = sql.exec("SELECT path, etag FROM ws_rows WHERE note_id = ? AND gone = 0", id).toArray()[0];
      return row ? { path: row.path, etag: row.etag } : null;
    },
    filesUnder: (prefix) => [...PEOPLE.keys()].filter((path) => path.startsWith(prefix)).map((path) => ({ path })),
  };
  const properties = new Map(PEOPLE);
  const facts = {
    props: ({ paths }) => ({ props: paths.filter((path) => properties.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: properties.get(path) }) })) }),
  };
  const now = () => clock;
  const states = askStates(sql, { ...runner, waiting: (bot) => watch.waiting(bot), bots: () => bots, facts, areasRoot: () => "areas", rows, now });
  const inbox = withAskStates(botInbox(sql, { rows, now }), states, sql, { rows, now });
  const flag = { pinned, waitingOn };
  // The row index, as the object keeps it: a sheet's rows at its newest save.
  const sheets = (noteIds) => new Map(noteIds.flatMap((id) => {
    const row = rows.byNoteId(id);
    const read = row && files.has(row.path) ? readDeclared(LIFECYCLE, files.get(row.path)) : null;
    return read?.whole && read.bad.length === 0 ? [[id, { etag: row.etag, rows: read.rows }]] : [];
  }));
  const watch = lifecycleAsksWatch(appDb(sql), { rows, sheets, ...objectPeople({ facts, rows, bots: () => bots, areasRoot: () => "areas" }), inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", pinned: () => flag.pinned, waitingOn: () => flag.waitingOn, ...(holderOf ? { holderOf } : {}), now });
  let version = 0;
  const save = (text, path = SHEET) => {
    version += 1;
    const held = rows.byPath(path);
    if (held === null) sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES (?, ?, ?, 'file', ?)", `r-${path}`, `n-${files.size + 1}`, path, `e${version}`);
    else sql.exec("UPDATE ws_rows SET etag = ? WHERE path = ?", `e${version}`, path);
    files.set(path, text);
    return watch.saved({ path, text });
  };
  const apps = { waiting: () => watch.waiting() };
  return { sql, transact, inbox, watch, apps, save, files, rows, flag, properties, tick: (ms) => (clock += ms) };
}

const sheet = (...lines) => [HEAD, ...lines].join("\n") + "\n";
const keys = (items) => items.map((item) => item.thread).sort();

// ---- waiting_on (SUPA-207, flag off by default) ----
const WHEAD = "id,step,type,owner,approvers,waiting_on,due,state,by,at,link,approved";
const wsheet = (...lines) => [WHEAD, ...lines].join("\n") + "\n";
const LIVE = (waiting) => `live,Live,blocking,Steve Jobs,Urkel,${waiting},2026-12-10 11:00 AM ET,active,,,,`;

test("flag off: waiting_on changes nothing", { skip }, () => {
  const { inbox, save } = world();
  save(wsheet(LIVE("Ada")));
  assert.deepEqual(keys(inbox.check("steve-jobs")), ["lifecycle:live"], "the owner still asks");
  assert.deepEqual(keys(inbox.check("urkel")), ["lifecycle:live"], "and the approver");
  assert.equal(inbox.check("grok-bot").length, 0, "nobody else is asked");
});

test("a step waiting on someone leaves its owner and approvers, shows for who it waits on, and returns as one item when cleared", { skip }, async () => {
  const { inbox, watch, save, tick } = world({ waitingOn: true });
  save(wsheet(LIVE("Ada")));
  assert.equal(inbox.check("steve-jobs").length, 0, "the owner's check no longer holds it");
  assert.equal(inbox.check("urkel").length, 0, "nor its approver's");
  const grok = watch.describe("grok-bot", inbox.check("grok-bot"));
  assert.equal(grok.length, 1, "a person's step goes to their delegate");
  assert.deepEqual(grok[0].lifecycle.roles, ["waiting"]);
  assert.deepEqual(grok[0].lifecycle.via, ["Ada"]);
  tick(60 * 60 * 1000);
  const store = { treeFacts: noCard, objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
  const text = (await botCheckAnswer(store, "Grok Bot", null, NOW + 60 * 60 * 1000, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(text, /lifecycle step "Live" \(live\) of inbox-steps: waiting on you for Ada \(you are their executive assistant\)/);
  assert.match(text, /the step's owner is blocked on you: do what it needs, then clear waiting_on/);
  // Cleared in the sheet: the owner (and approver) get it back as one item, and the delegate's row goes.
  save(wsheet(LIVE("")));
  assert.deepEqual(keys(inbox.check("steve-jobs")), ["lifecycle:live"]);
  assert.deepEqual(keys(inbox.check("urkel")), ["lifecycle:live"]);
  assert.equal(inbox.check("grok-bot").length, 0);
  // Setting it again takes it out of the owner's check once more, with no duplicate row for the one it waits on.
  save(wsheet(LIVE("Workhorse")));
  assert.equal(inbox.check("steve-jobs").length, 0);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:live"]);
});

test("a step its owner can't do goes to the project's holder to give on, until its state is another", { skip }, async () => {
  const asked = [];
  const { inbox, watch, save } = world({ pinned: true, holderOf: (about) => (asked.push(about), "workhorse") });
  const step = (owner, state) => wsheet(`live,Live,blocking,${owner},,,,${state},,,,`);
  save(step("Steve Jobs", "can't"));
  assert.deepEqual(asked, ["projects/inbox-steps/about.md"]);
  assert.equal(inbox.check("steve-jobs").length, 0, "they answered it");
  const mine = watch.describe("workhorse", inbox.check("workhorse"));
  assert.deepEqual(mine[0].lifecycle.roles, ["cant"]);
  assert.equal(mine[0].lifecycle.unblock.blocked, false, "it is this bot's to move, not a wait");
  const store = { treeFacts: noCard, objectBots: { check: async () => ({ previousAt: NOW, items: mine }) } };
  const text = (await botCheckAnswer(store, "Workhorse", null, NOW, async () => [{ bot: "workhorse", name: "Workhorse" }])).content[0].text;
  assert.match(text, /yours to give to somebody else/);
  save(step("Urkel", "active"));
  assert.equal(inbox.check("workhorse").length, 0);
  assert.deepEqual(keys(inbox.check("urkel")), ["lifecycle:live"]);
  // The holder's own step has nobody to go to: it stays with them, as a block they record.
  save(step("Workhorse", "can't"));
  assert.deepEqual(watch.describe("workhorse", inbox.check("workhorse"))[0].lifecycle.roles, ["owner"]);
});

test("a waiting_on name with no inbox keeps the step with its owner and is reported", { skip }, () => {
  const { inbox, watch, save } = world({ waitingOn: true });
  const result = save(wsheet(LIVE("CI run")));
  assert.equal(result.unknown, 1);
  assert.deepEqual(keys(inbox.check("steve-jobs")), ["lifecycle:live"], "work is never hidden behind a name nobody reads");
  assert.deepEqual(watch.unknown().map((each) => each.name), ["CI run"]);
});

test("a waiting_on that names the owner is ignored", { skip }, () => {
  const { inbox, save } = world({ waitingOn: true });
  save(wsheet(LIVE("Steve Jobs")));
  assert.deepEqual(keys(inbox.check("steve-jobs")), ["lifecycle:live"]);
});

test("turning the waiting_on flag on re-reads every sheet without waiting for a save", { skip }, () => {
  const { inbox, watch, save, flag, files } = world();
  save(wsheet(LIVE("Ada")));
  assert.deepEqual(watch.stale(), []);
  flag.waitingOn = true;
  assert.deepEqual(watch.stale(), [SHEET]);
  watch.saved({ path: SHEET, text: files.get(SHEET) });
  assert.equal(inbox.check("steve-jobs").length, 0);
  assert.deepEqual(watch.stale(), []);
});

test("new managed lifecycle steps wake once by version and retry through the durable alarm", { skip }, async () => {
  const calls = [];
  const runner = {
    managed: (name) => name === "workhorse",
    signal: async (message) => {
      calls.push(message);
      return { ok: calls.length > 1 };
    },
  };
  const { save, inbox, tick } = world({ runner });
  const active = sheet("code,Code complete,blocking,Workhorse,Urkel,,active,,,,");
  save(active);
  save(active);
  const states = inbox.states;
  assert.equal(states.wake(), NOW);
  states.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ["bot", "type", "version"]);
  assert.equal(calls[0].bot, "workhorse");
  assert.equal(calls[0].type, "wake");
  assert.ok(calls[0].version);
  tick(60000);
  states.run();
  await new Promise((resolve) => setImmediate(resolve));
  tick(120000);
  states.run();
  assert.deepEqual(calls, [calls[0], calls[0]]);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:code"]);
});

test("doc signal uses row key even when thread differs and drops withdrawn work", { skip }, () => {
  const calls = [];
  const { inbox } = world({ runner: { managed: () => true, signal: (message) => calls.push(message) } });
  const doc = { bot: "worker", kind: "doc", note: "brief.md", thread: null, threadKey: "line:123" };
  inbox.add(doc);
  assert.equal(inbox.states.wake(), NOW);
  inbox.dropDoc("worker", doc, doc.threadKey);
  inbox.states.run();
  assert.equal(calls.length, 0);
  inbox.add(doc);
  inbox.states.run();
  assert.equal(calls.length, 1);
});

test("a late response cannot erase a newer version, and rollback cancels retries", { skip }, async () => {
  let resolve;
  let enabled = true;
  const calls = [];
  const runner = {
    managed: () => enabled,
    signal: (message) => {
      calls.push(message);
      return new Promise((done) => { resolve = done; });
    },
  };
  const { save, inbox, tick } = world({ runner });
  const code = (hour) => sheet(`code,Code complete,blocking,Workhorse,,2026-12-10 ${hour}:00 AM ET,active,,,,`);
  save(code(9));
  inbox.states.run();
  save(code(10));
  resolve({ ok: true });
  await new Promise((done) => setImmediate(done));
  inbox.states.run();
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].version, calls[1].version);
  resolve({ ok: false });
  enabled = false;
  tick(60000);
  inbox.states.run();
  enabled = true;
  tick(120000);
  inbox.states.run();
  assert.equal(calls.length, 2);
});

test("exhausted doc wakes report one anonymous event and preserve the assignment", { skip }, async (t) => {
  const events = [];
  let calls = 0;
  const runner = {
    managed: () => true,
    signal: async () => {
      calls++;
      throw Error("sensitive transport detail");
    },
  };
  const { save, inbox, tick } = world({ runner });
  save(sheet("code,Code complete,blocking,Workhorse,,,active,,,,"));
  t.mock.method(console, "log", (line) => events.push(JSON.parse(line)));
  for (let i = 0; i < 9; i++) {
    inbox.states.run();
    await new Promise((done) => setImmediate(done));
    tick(32 * 60 * 1000);
  }
  assert.equal(calls, 7);
  assert.deepEqual(events, [{ event: "doc_wake_exhausted", attempts: 7 }]);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:code"]);
});

test("an enabled workspace bootstraps live documents once per managed bot without replaying mail", { skip }, async () => {
  const calls = [];
  let enabled = false;
  const runner = {
    managed: (name) => enabled && name !== "urkel",
    signal: async (message) => (calls.push(message), { ok: true }),
  };
  const { sql, transact, save, inbox, apps } = world({ runner });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  save(sheet("code,Build,blocking,Workhorse,Urkel,,active,,,,"));
  save(sheet("qa,Test,blocking,Workhorse,,,active,,,,"), "projects/second/lifecycle.csv");
  save(sheet("qa,Test,blocking,Billy,,,blocked,,,,"), "projects/blocked/lifecycle.csv");
  save(sheet("qa,Test,blocking,Billy,,,waiting,,,,"), "projects/waiting/lifecycle.csv");
  save(sheet("qa,Test,blocking,Billy,,,done,,,,"), "projects/done/lifecycle.csv");
  inbox.read("workhorse", { noteId: "n-1", note: SHEET }, NOW);
  inbox.read("workhorse", { noteId: "n-2", note: "projects/second/lifecycle.csv" }, NOW);
  inbox.add({ bot: "billy", note: "x.md", kind: "mail", addressed: "one" });
  sql.exec("INSERT INTO ws_rows (note_id, path, kind) VALUES ('doc', 'open.md', 'file')");
  sql.exec("INSERT INTO ws_doc_asks VALUES ('doc', 'alpha', 'line1'), ('doc', 'beta', 'line2')");
  for (const [bot, threadKey] of [["alpha", "line1"], ["beta", "line2"], ["gamma", "removed"]]) {
    inbox.add({ bot, kind: "doc", noteId: "doc", note: "open.md", threadKey });
  }
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  const store = { sql, transact, areaRoutines: { inbox }, apps };
  enabled = true;
  assert.equal(bootstrapDocs(store, NOW), 3);
  assert.equal(bootstrapDocs(store, NOW), 0);
  sql.exec("DELETE FROM ws_doc_asks WHERE bot = 'beta'");
  inbox.states.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(m => m.bot).sort(), ["alpha", "workhorse"]);
  for (const call of calls) assert.deepEqual(Object.keys(call).sort(), ["bot", "type", "version"]);
  assert.equal(bootstrapDocs(store, NOW), 0);
  inbox.states.run();
  assert.equal(calls.length, 2);
  assert.equal(inbox.check("workhorse").length, 2);
});

test("a managed step becoming active after bootstrap wakes once even if owner and due are unchanged", { skip }, async () => {
  const calls = [];
  let enabled = false;
  const runner = {
    managed: (bot) => enabled && bot === "workhorse",
    signal: async (message) => (calls.push(message), { ok: true }),
  };
  const { sql, transact, save, inbox, tick, apps } = world({ runner });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  const step = (state) => sheet(`code,Build,blocking,Workhorse; Urkel,,,${state},,,,`);
  save(step("blocked"));
  for (const bot of ["workhorse", "urkel"]) inbox.read(bot, { noteId: "n-1", note: SHEET }, NOW);
  enabled = true;
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  assert.equal(bootstrapDocs({ sql, transact, areaRoutines: { inbox }, apps }, NOW), 0);
  tick(100);
  save(step("active"));
  inbox.states.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.bot), ["workhorse"]);
  assert.equal(inbox.check("urkel")[0].at, NOW, "self-hosted queue unchanged");
  tick(100);
  save(step("active"));
  inbox.states.run();
  assert.equal(calls.length, 1);
});

test("bootstrap includes the blocker named by waiting_on and rechecks it before delivery", { skip }, async () => {
  const calls = [];
  let enabled = false;
  const runner = {
    managed: () => enabled,
    signal: async (message) => (calls.push(message), { ok: true }),
  };
  const { sql, transact, save, inbox, apps } = world({ runner, waitingOn: true });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  save(wsheet(LIVE("Ada").replace("active", "blocked")));
  save(wsheet(LIVE("Kim").replace("active", "waiting")), "projects/other/lifecycle.csv");
  enabled = true;
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  assert.equal(bootstrapDocs({ sql, transact, areaRoutines: { inbox }, apps }, NOW), 2);
  save(wsheet(LIVE("Kim").replace("active", "done")), "projects/other/lifecycle.csv");
  inbox.states.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.bot), ["grok-bot"]);
});

test("retiring indexed runner quotes prevents bootstrap and outstanding retries without losing genuine work", { skip }, async () => {
  const { retireTranscriptLines } = await import("../src/workspaceStore/docAsks.js");
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  const calls = [];
  const runner = { managed: () => true, signal: async (message) => (calls.push(message.bot), { ok: true }) };
  const { sql, transact, save, inbox, apps } = world({ runner });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  save(sheet("code,Build,blocking,Workhorse,,,active,,,,"));
  const path = "bots/owner/worker/sessions/2026-12-06T00-50-00Z.md";
  sql.exec("INSERT INTO ws_rows (note_id, path, kind) VALUES ('s', ?, 'file')", path);
  for (const [bot, threadKey] of [["alpha", "l1234abcd"], ["beta", "c1234abcd"]]) {
    sql.exec("INSERT INTO ws_doc_asks VALUES ('s', ?, ?)", bot, threadKey);
    inbox.add({ bot, kind: "doc", note: path, noteId: "s", threadKey });
  }
  const objects = { get: () => ({ body: new TextEncoder().encode("---\nkind: bot-session\n---\n") }) };
  const store = { sql, transact, areaRoutines: { inbox }, objects, apps };
  retireTranscriptLines(store);
  retireTranscriptLines(store);
  assert.deepEqual(inbox.check("alpha"), []);
  assert.equal(inbox.check("beta").length, 1);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:code"]);
  assert.equal(bootstrapDocs(store, NOW), 2);
  inbox.states.run();
  assert.deepEqual([...new Set(calls)].sort(), ["beta", "workhorse"]);
});

test("parked project suspends existing and stale lifecycle asks; resume reads the current sheet", { skip }, () => {
  const { inbox, watch, save, files, properties, rows } = world({ pinned: true });
  const about = "projects/inbox-steps/about.md";
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Unrouted,,active,,,,"));
  const noteId = rows.byPath(SHEET).noteId;
  inbox.add({ bot: "urkel", noteId, note: SHEET, kind: "doc", thread: "lifecycle:brief", threadKey: "lifecycle:brief", ask: true });
  assert.equal(watch.pinnedIn("steve-jobs", noteId).length, 1);
  properties.set(about, { status: " Deferred " });
  watch.treeChanged({ paths: [about] });
  assert.deepEqual(keys(inbox.check("steve-jobs")), []);
  assert.deepEqual(keys(inbox.check("urkel")), []);
  assert.deepEqual(watch.pinnedIn("steve-jobs", noteId), []);
  assert.deepEqual(watch.unknown(), []);
  save(sheet("review,Review,blocking,Workhorse,,,active,,,,"));
  assert.deepEqual(keys(inbox.check("workhorse")), []);
  assert.deepEqual(watch.stale(), []);
  properties.set(about, { status: "active" });
  // Saving about.md tells the watcher, as the object does (`workspaceStore.js` onPut, onTreeChange).
  watch.treeChanged({ paths: [about] });
  assert.deepEqual(watch.stale((path) => path === about), [], "seeing the project note does not grant access to the sheet");
  assert.deepEqual(watch.stale((path) => path === SHEET), [SHEET], "sheet access controls discovery after resume");
  watch.saved({ path: SHEET, text: files.get(SHEET) });
  assert.deepEqual(keys(inbox.check("steve-jobs")), []);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:review"]);
});

test("the stale sweep retires already-indexed lifecycle asks when the project park was missed", { skip }, () => {
  const { inbox, watch, save, properties } = world();
  save(sheet("brief,Write the brief,blocking,Steve Jobs,,,active,,,,"));
  properties.set("projects/inbox-steps/about.md", { status: "parked" });
  assert.deepEqual(watch.stale(), []);
  assert.deepEqual(keys(inbox.check("steve-jobs")), []);
});

test("park wording outside an explicit folder-project status leaves the lifecycle open", { skip }, () => {
  const { inbox, watch, save, properties } = world();
  const active = sheet("work,Do the work,blocking,Steve Jobs,,,active,,,,");
  const about = "projects/inbox-steps/about.md";
  const solo = "projects/solo.lifecycle.csv";
  properties.set(about, { status: "parked pending review" });
  properties.set("projects/solo.md", { status: "parked" });
  save(active);
  save(active, solo);
  assert.equal(inbox.check("steve-jobs").length, 2);
  properties.set(about, { status: "parked" });
  watch.treeChanged({ paths: [about] });
  assert.deepEqual(inbox.check("steve-jobs").map((ask) => ask.note), [solo]);
});

test("an open step keeps its age across routing, but a new episode starts fresh", { skip }, () => {
  const { inbox, watch, save, tick } = world({ waitingOn: true });
  const since = bot => watch.describe(bot, inbox.check(bot))[0].lifecycle.since;
  save(wsheet(LIVE("")));
  const start = since("steve-jobs");
  tick(60000);
  save(wsheet(LIVE("Workhorse")));
  assert.equal(since("workhorse"), start);
  tick(60000);
  save(wsheet(LIVE("Ada")));
  assert.equal(since("grok-bot"), start);
  save(wsheet(LIVE("")));
  assert.equal(since("steve-jobs"), start);
  save(wsheet());
  tick(60000);
  save(wsheet(LIVE("")));
  assert.ok(since("steve-jobs") > start);
});

test("lifecycle asks set from to the step owner rather than hardcoded lifecycle", { skip }, () => {
  const { sql, save } = world();
  const senderOf = (bot, thread) => sql.exec("SELECT sender FROM ws_ask_states WHERE bot = ? AND thread_key = ?", bot, thread).toArray()[0]?.sender;
  const queuedFrom = (bot, thread) => sql.exec("SELECT sender FROM ws_bot_asks WHERE bot = ? AND thread_key = ?", bot, thread).toArray()[0]?.sender;

  // Bot owner with approver: both rows carry the owner's bot mail name.
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,active,,,,"));
  assert.equal(senderOf("urkel", "lifecycle:brief"), "steve-jobs");
  assert.equal(queuedFrom("urkel", "lifecycle:brief"), "steve-jobs");
  // The ask for the owner itself is not signed with its own name (rule 5): the runner's seat signs it.
  assert.equal(senderOf("steve-jobs", "lifecycle:brief"), "workhorse");
  assert.equal(queuedFrom("steve-jobs", "lifecycle:brief"), "workhorse");

  // Multiple owners with parenthetical roles: first owner with an inbox wins.
  save(sheet("scope,Scope,blocking,Steve Jobs (scope); Urkel (screens),Workhorse,,active,,,,"), "projects/multi/lifecycle.csv");
  assert.equal(senderOf("workhorse", "lifecycle:scope"), "steve-jobs");

  // Human owner: resolves to their delegate bot's mail name.
  save(sheet("signoff,Sign off,blocking,Ada,Urkel,,active,,,,"), "projects/human/lifecycle.csv");
  assert.equal(senderOf("urkel", "lifecycle:signoff"), "grok-bot");

  // Unregistered owner and no Hermes card here: the runner's own seat (Workhorse), never the plain owner name (it has no inbox) nor "lifecycle".
  save(sheet("mystery,Mystery,blocking,Unknown Owner (temp),Urkel,,active,,,,"), "projects/unknown/lifecycle.csv");
  assert.equal(senderOf("urkel", "lifecycle:mystery"), "workhorse");

  // Empty owner: the runner's seat, never "lifecycle".
  save(sheet("empty,Empty,blocking,,Urkel,,active,,,,"), "projects/empty/lifecycle.csv");
  assert.equal(senderOf("urkel", "lifecycle:empty"), "workhorse");

  // Failed verification step with a builder: responsible owner is the builder.
  const bhead = "id,step,type,owner,builder,approvers,due,state,by,at,link,approved";
  save([bhead, "qa,QA,verification,Steve Jobs,Workhorse,Urkel,,failed,,,,"].join("\n") + "\n", "projects/failed/lifecycle.csv");
  assert.equal(senderOf("workhorse", "lifecycle:qa"), null, "the builder is the only reachable name and it is the addressee; an ask is never signed with its own name");
});

test("lifecycle asks never dead-letter as not_member even when isMember returns false", { skip }, () => {
  const { sql, inbox, save, tick } = world({ runner: { isMember: () => false } });
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,active,,,,"));
  tick(LOOP_LIMIT_MS);
  inbox.states.run();
  const row = sql.exec("SELECT sender, dead_reason, escalated_to FROM ws_ask_states WHERE bot = 'urkel' AND thread_key = 'lifecycle:brief'").toArray()[0];
  assert.equal(row.sender, "steve-jobs");
  assert.equal(row.dead_reason, null, "doc/lifecycle asks are not mail-note membership checks");
  assert.equal(row.escalated_to, "grok-bot", "escalates normally to the bot's principal delegate");
});

// CTO ruling (t_52bp): an ownerless ask is sent from Hermes so replies reach an inbox. Sabotage: restore `owners[0]` → fails.
test("an ask whose owner has no inbox is sent from Hermes when Hermes has a card", { skip }, () => {
  CARDS.set("hermes", { slug: "hermes", path: "bots/ada/hermes/about.md", ownerFolder: "ada", props: { holder: "Hermes" } });
  try {
    const { sql, save } = world();
    save(sheet("mystery,Mystery,blocking,Claude Project,Urkel,,active,,,,"));
    const sender = sql.exec("SELECT sender FROM ws_ask_states WHERE bot = 'urkel' AND thread_key = 'lifecycle:mystery'").toArray()[0]?.sender;
    assert.equal(sender, "hermes");
    assert.equal(sql.exec("SELECT sender FROM ws_bot_asks WHERE bot = 'urkel' AND thread_key = 'lifecycle:mystery'").toArray()[0]?.sender, "hermes");
  } finally {
    CARDS.delete("hermes");
  }
});

// Hermes t_re8e (relay-and-dark-seats rule 5): an ask is never signed with its addressee's own name, or it arrives as
// that bot's own message and dead-letters. Sabotage: drop `other(...)` in `senderOf` → the first assertion fails.
test("a lifecycle ask is never signed with the name of the bot it is for", { skip }, () => {
  const { sql, save } = world();
  const sender = (bot, thread) => sql.exec("SELECT sender FROM ws_bot_asks WHERE bot = ? AND thread_key = ?", bot, thread).toArray()[0]?.sender;
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Steve Jobs,,active,,,,"), "projects/self/lifecycle.csv");
  assert.notEqual(sender("steve-jobs", "lifecycle:brief"), "steve-jobs");
  assert.equal(sender("steve-jobs", "lifecycle:brief"), "workhorse");
  save(sheet("qa,QA,blocking,Steve Jobs,Workhorse,,active,,,,"), "projects/self2/lifecycle.csv");
  assert.notEqual(sender("workhorse", "lifecycle:qa"), "workhorse");
});
