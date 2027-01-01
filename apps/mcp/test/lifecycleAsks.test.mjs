// Lifecycle steps in the bots' inboxes (`packages/projects/object/lifecycleAsks.js`, @supa projects/lifecycle-inbox-tasks,
// signed off 2026-12-08): each open step of a project's lifecycle.csv is an ask in the inbox of whoever it waits on,
// until the sheet moves it. Fake values only.
//
// Sabotage: drop `queue?.add?.(...)` from `lifecycleAsks.js` → "an approver's row" fails; drop the `people.botOf`
// branch of `inboxOf` → "a person reaches their delegate" fails; keep no `unknown` in `stepsNow.js` `said` → "a name with
// no inbox" fails; drop `NOT (${appAsks.keptWhere})` from `botInbox.js` `prune` → "survives 14 days" fails; drop
// `!appAsks.isKept(row) &&` from `answeredIn`, or both the filter and the `NOT` in `close` → "a close does not clear it" fails.
// Waiting on (SUPA-207, `CONTEXT_LIFECYCLE_WAITING_ON`): drop the `blockedOn` branch of `saved` → "a step waiting on someone
// leaves its owner" fails; drop `+waiting` from `modeNow` → "turning the flag on re-reads" fails; drop the `unknown.push` for
// `waiting_on` → "a waiting_on name with no inbox" fails; drop the `waiting` branch of `botCheck.js` `lifecycleLine` → "the line" fails.
// Pinned (phase 2, `CONTEXT_LIFECYCLE_PINNED`): drop `ownerOnlyWhenBlocked: pinnedOn()` → "a blocked step asks only its
// owner" fails; drop the `mode` check in `stale` → "turning the flag on re-reads" fails; return [] from `pinnedIn` →
// "a close is refused" fails; drop the PINNED branch of `botCheck.js` `lifecycleLine` → "the unblock note" fails.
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
import { handOverUnread } from "../src/apps/unreadSheets.js";
import { unreadLifecycles } from "../src/projects/rules.js";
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

function world({ runner = {}, pinned = false, waitingOn = false } = {}) {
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
  const states = askStates(sql, { ...runner, bots: () => bots, facts, areasRoot: () => "areas", rows, now });
  const inbox = withAskStates(botInbox(sql, { rows, now }), states, sql, { rows, now });
  const flag = { pinned, waitingOn };
  // The row index, as the object keeps it: a sheet's rows at its newest save.
  const sheets = (noteIds) => new Map(noteIds.flatMap((id) => {
    const row = rows.byNoteId(id);
    const read = row && files.has(row.path) ? readDeclared(LIFECYCLE, files.get(row.path)) : null;
    return read?.whole && read.bad.length === 0 ? [[id, { etag: row.etag, rows: read.rows }]] : [];
  }));
  const watch = lifecycleAsksWatch(appDb(sql), { rows, sheets, ...objectPeople({ facts, rows, bots: () => bots, areasRoot: () => "areas" }), inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", pinned: () => flag.pinned, waitingOn: () => flag.waitingOn, now });
  let version = 0;
  const save = (text, path = SHEET) => {
    version += 1;
    const held = rows.byPath(path);
    if (held === null) sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES (?, ?, ?, 'file', ?)", `r-${path}`, `n-${files.size + 1}`, path, `e${version}`);
    else sql.exec("UPDATE ws_rows SET etag = ? WHERE path = ?", `e${version}`, path);
    files.set(path, text);
    return watch.saved({ path, text });
  };
  return { sql, transact, inbox, watch, save, files, rows, flag, properties, tick: (ms) => (clock += ms) };
}

const sheet = (...lines) => [HEAD, ...lines].join("\n") + "\n";
const keys = (items) => items.map((item) => item.thread).sort();

test("the app's rules: which sheet is a project's, which steps are open, who they wait on", () => {
  assert.deepEqual(projectOfLifecycle("projects/inbox-steps/lifecycle.csv"), { project: "inbox-steps", path: "projects/inbox-steps/lifecycle.csv" });
  assert.deepEqual(projectOfLifecycle("projects/solo.lifecycle.csv"), { project: "solo", path: "projects/solo.lifecycle.csv" });
  assert.equal(projectOfLifecycle("projects/lifecycle.csv"), null, "the folder's shared sheet is a template");
  assert.equal(projectOfLifecycle("archive/projects/old/lifecycle.csv"), null);
  assert.equal(projectOfLifecycle("projects/_templates/x/lifecycle.csv"), null);
  const steps = lifecycleSteps(sheet("brief,Write the brief,blocking,Steve Jobs,,,done,,,,", "ux,UX review,verification,Steve Jobs,Urkel,,waiting,,,,", "qa,QA,verification,Steve Jobs,Workhorse,,active,,,,", "live,Live,blocking,Steve Jobs,,,waiting,,,,"));
  assert.deepEqual(currentSteps(steps).map((step) => step.id), ["ux", "qa"], "neighbouring verification steps run side by side");
  const [shared] = lifecycleSteps(sheet("brief,Write the brief,blocking,Steve Jobs (scope); Urkel (screens),Workhorse,,active,,,,"));
  assert.deepEqual(waitsOn(shared), [{ name: "Steve Jobs", role: "owner" }, { name: "Urkel", role: "owner" }, { name: "Workhorse", role: "approve" }], "several owners split on ';' as approvers do");
});

test("an approver's row is added for an open step and leaves when they approve; the owner's when the step is done", { skip }, () => {
  const { inbox, save } = world();
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel; Workhorse,2026-12-09 9:00 AM ET,active,,,,"));
  const urkel = inbox.check("urkel");
  assert.deepEqual(keys(urkel), ["lifecycle:brief"]);
  assert.equal(urkel[0].kind, "doc");
  assert.equal(urkel[0].due, Date.parse("2026-12-09T14:00:00.000Z"));
  assert.deepEqual(keys(inbox.check("steve-jobs")), ["lifecycle:brief"]);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"]);
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel; Workhorse,2026-12-09 9:00 AM ET,active,,,,Urkel (9:08 PM ET)"));
  assert.equal(inbox.check("urkel").length, 0, "approved leaves the queue");
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"], "the other approver still owes it");
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel; Workhorse,,done,Steve Jobs,2026-12-08 10:50 PM ET,,Urkel; Workhorse", "code,Code complete,blocking,Workhorse,,2026-12-10 10:00 AM ET,active,,,,"));
  assert.equal(inbox.check("steve-jobs").length, 0, "a done step leaves its owner's queue");
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:code"], "and the next step reaches its owner");
});

test("a sheet's UTC due is that instant, and one stored five hours late is corrected by the next sweep", { skip }, () => {
  const { sql, inbox, watch, save } = world();
  save(sheet("brief,Write the brief,blocking,Steve Jobs,,2026-12-09T15:00:00Z,active,,,,"));
  const due = Date.parse("2026-12-09T15:00:00Z");
  assert.equal(inbox.check("steve-jobs")[0].due, due);
  // As the old reader left it: read under the old rules, the time taken for Eastern.
  sql.exec("UPDATE ws_last_read SET said = 'routing-v2:'");
  assert.deepEqual(watch.stale(), [SHEET], "a sheet read under the old rules is read again");
});

test("a person reaches their delegate seat, the line saying for whom", { skip }, async () => {
  const { inbox, watch, save, tick } = world();
  save(sheet("brief,Write the brief,blocking,Steve Jobs,,,done,Steve Jobs,2026-12-08 9:00 PM ET,,", "assign,Work assigned,blocking,Steve Jobs,Ada; Kimberly,2026-12-09 10:00 AM ET,active,,,,"));
  tick(2 * 60 * 60 * 1000);
  const grok = watch.describe("grok-bot", inbox.check("grok-bot"));
  assert.equal(grok.length, 1);
  assert.deepEqual(grok[0].lifecycle.via, ["Ada"]);
  assert.deepEqual(grok[0].lifecycle.roles, ["approve"]);
  assert.equal(inbox.check("billy").length, 1, "a person named by their aka reaches their delegate too");
  const store = { treeFacts: noCard, objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
  const text = (await botCheckAnswer(store, "Grok Bot", null, NOW + 2 * 60 * 60 * 1000, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(text, /lifecycle step "Work assigned" \(assign\) of inbox-steps: approve for Ada \(you are their executive assistant\), waiting 4h, due Wed Dec 9 10:00 AM ET: projects\/inbox-steps\/lifecycle.csv/);
  assert.match(text, /only with their own words/);
});

test("a name with no inbox is flagged, never sent anywhere", { skip }, () => {
  const { inbox, watch, save } = world();
  save(sheet("brief,Write the brief,blocking,Stev Jobs,Urkel,,active,,,,"));
  assert.deepEqual(watch.unknown(), [{ path: SHEET, step: "brief", stepName: "Write the brief", name: "Stev Jobs" }]);
  assert.equal(noInboxWords("Stev Jobs"), "Step waits on Stev Jobs, who has no inbox");
  assert.equal(inbox.check("urkel").length, 1);
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,active,,,,"));
  assert.deepEqual(watch.unknown(), [], "a fixed name clears the flag");
  assert.deepEqual(watch.unknown(() => false), [], "only in sheets the reader may open");
});

test("names with no inbox are checked again on read: each of a cell's, and one given a card since (SUPA-201)", { skip }, () => {
  const { watch, save } = world();
  save(sheet("brief,Write the brief,blocking,Stev Jobs; Urkel; Nobody Here,,,active,,,,"));
  const named = () => watch.unknown().map(({ name }) => name);
  assert.deepEqual(named(), ["Stev Jobs", "Nobody Here"]);
  CARDS.set("nobody-here", { slug: "nobody-here", path: "bots/ada/nobody-here/about.md", ownerFolder: "ada", props: { holder: "Nobody Here" } });
  try {
    assert.deepEqual(named(), ["Stev Jobs"]);
  } finally {
    CARDS.delete("nobody-here");
  }
});

test("a step's row survives 14 days and the 50-ask cap", { skip }, () => {
  const { inbox, save, tick } = world();
  save(sheet("brief,Write the brief,blocking,Workhorse,,,active,,,,"));
  tick(BOT_INBOX_KEPT_MS + 24 * 60 * 60 * 1000);
  for (let n = 0; n < MAX_PER_BOT + 5; n += 1) inbox.add({ bot: "workhorse", note: `areas/ops/mail/m${n}.md`, kind: "mail", at: NOW + BOT_INBOX_KEPT_MS + n, ask: true, addressed: "one", thread: `t_${n}` });
  const items = inbox.check("workhorse");
  assert.ok(items.some((item) => item.thread === "lifecycle:brief"), "kept past the age and size limits");
  assert.equal(items.filter((item) => item.kind === "mail").length, MAX_PER_BOT);
});

test("a close or a reply does not clear a step's row; only the sheet does", { skip }, () => {
  const { inbox, save, rows, tick } = world();
  save(sheet("brief,Write the brief,blocking,Workhorse,,,active,,,,"));
  const where = { noteId: rows.byPath(SHEET).noteId, note: SHEET };
  tick(60_000);
  inbox.close("workhorse", where, { reason: "won't do" });
  inbox.clear("workhorse", where, NOW + 60_000);
  inbox.closeAsk("workhorse", where, NOW + 60_000);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"]);
  save(sheet("brief,Write the brief,blocking,Workhorse,,,skipped,,,,"));
  assert.equal(inbox.check("workhorse").length, 0);
});

test("launch: every open step gets its row, and a check-in's sweep hands over the sheets not read yet", { skip }, async () => {
  const { sql, inbox, watch, files } = world();
  sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES ('r1', 'n1', ?, 'file', 'e1')", SHEET);
  sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES ('r2', 'n2', 'projects/lifecycle.csv', 'file', 'e1')");
  files.set(SHEET, sheet("brief,Write the brief,blocking,Workhorse,,,active,,,,"));
  assert.deepEqual(watch.stale(), [SHEET], "the template is no project's");
  const store = {
    get: async (path) => (files.has(path) ? { text: async () => files.get(path) } : null),
    objectBots: { lifecycleStale: async () => watch.stale(), lifecycleSaved: async (path, text) => watch.saved({ path, text }) },
  };
  assert.equal(await handOverUnread(store, unreadLifecycles), 1);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"]);
  assert.deepEqual(watch.stale(), [], "read once, until its etag moves");
});

// ---- pinned unblock asks (phase 2) ----
const PHEAD = "id,step,type,owner,approvers,done when,prompt,due,state,by,at,link,approved";
const psheet = (...lines) => [PHEAD, ...lines].join("\n") + "\n";
const BLOCKED = '"brief","Write the brief","blocking","Workhorse","Ada; Urkel","The owner records a decision to resume.","Workhorse is waiting on Steve Jobs for a scope decision.","","blocked","","","",""';

test("a blocked step asks only its owner when pinned, and its approvers when not", { skip }, async () => {
  const off = world();
  off.save(psheet(BLOCKED));
  assert.equal(off.inbox.check("urkel").length, 1, "flag off: unchanged, approvers asked");
  assert.equal(off.inbox.check("grok-bot").length, 1);
  const { inbox, save, watch, flag, files } = world({ pinned: true });
  save(psheet(BLOCKED));
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"]);
  assert.equal(inbox.check("urkel").length, 0, "never the approvers of a blocked step");
  assert.equal(inbox.check("grok-bot").length, 0, "nor a person's delegate");
  save(psheet(BLOCKED.replace('"blocked"', '"active"')));
  assert.equal(inbox.check("urkel").length, 1, "an active step asks its approvers again");
  // Turning the flag off (or on) reads every sheet again, without waiting for its next save.
  assert.deepEqual(watch.stale(), []);
  flag.pinned = false;
  assert.deepEqual(watch.stale(), [SHEET]);
  watch.saved({ path: SHEET, text: files.get(SHEET) });
  assert.deepEqual(watch.stale(), []);
});

test("turning the flag on re-reads a sheet and drops a blocked step's approver rows", { skip }, () => {
  const { inbox, save, watch, flag, files } = world();
  save(psheet(BLOCKED));
  assert.equal(inbox.check("urkel").length, 1);
  flag.pinned = true;
  assert.deepEqual(watch.stale(), [SHEET], "read under the old rules");
  watch.saved({ path: SHEET, text: files.get(SHEET) });
  assert.equal(inbox.check("urkel").length, 0);
});

test("the unblock note: what it waits on, since when, and the one action, from done when and prompt", { skip }, async () => {
  const { inbox, watch, save, tick } = world({ pinned: true });
  save(psheet('"code","Code complete","blocking","Workhorse","","every PR on the prs line is merged","Build behind an off flag.","","done","Workhorse","2026-12-08 10:00 PM ET","",""', '"qa","QA","verification","Bug Basher","Ada","Bug Basher ran basic checks on phone and desktop.","Run basic checks on the preview.","","active","","","",""'));
  tick(60 * 60 * 1000);
  const basher = watch.describe("bug-basher", inbox.check("bug-basher"));
  assert.equal(basher.length, 0, "Bug Basher has no card here");
  const grok = watch.describe("grok-bot", inbox.check("grok-bot"));
  assert.equal(grok[0].lifecycle.pinned, true);
  assert.deepEqual(grok[0].lifecycle.unblock, { waitsOn: 'Ada\'s approval of "QA"', action: "get Ada's yes in their own words, then add their name to its approved column", doneWhen: "Bug Basher ran basic checks on phone and desktop.", blocked: false });
  const store = { treeFacts: noCard, objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
  const text = (await botCheckAnswer(store, "Grok Bot", null, NOW + 60 * 60 * 1000, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(text, /PINNED\. Waiting 2h \(since Tue 10:00 PM ET\) on Ada's approval of "QA"\. To unblock: get Ada's yes/);
  assert.match(text, /Done when: Bug Basher ran basic checks on phone and desktop\./);
  assert.match(text, /can't be closed or dismissed/);
  assert.deepEqual(unblockNote({ step: "qa", stepName: "QA", owner: "Bug Basher", state: "active", doneWhen: "checked", prompt: "Run basic checks on the preview." }, ["owner"]), { waitsOn: 'Bug Basher to do "QA"', action: "Run basic checks on the preview; then set qa to done in the sheet with by, at and the link", doneWhen: "checked", blocked: false });
  assert.equal(unblockNote({ step: "brief", stepName: "Brief", owner: "Workhorse", state: "blocked", doneWhen: "", prompt: "" }, ["owner"]).waitsOn, 'Workhorse to unblock "Brief"');
  assert.equal(shortWords("a ".repeat(200), 20).length <= 20, true);
});

test("flag off: no unblock note and nothing pinned", { skip }, () => {
  const { inbox, watch, save, rows } = world();
  save(psheet(BLOCKED.replace('"blocked"', '"active"')));
  assert.equal(watch.describe("workhorse", inbox.check("workhorse"))[0].lifecycle.unblock, undefined);
  assert.deepEqual(watch.pinnedIn("workhorse", rows.byPath(SHEET).noteId), []);
});

test("a close is refused: the step is named with what clears it, and its row stays", { skip }, () => {
  const { inbox, watch, save, rows } = world({ pinned: true });
  save(psheet(BLOCKED.replace('"blocked"', '"active"')));
  const noteId = rows.byPath(SHEET).noteId;
  assert.deepEqual(watch.pinnedIn("workhorse", noteId), [{ project: "inbox-steps", step: "brief", stepName: "Write the brief", roles: ["owner"] }]);
  assert.deepEqual(watch.pinnedIn("urkel", noteId), [{ project: "inbox-steps", step: "brief", stepName: "Write the brief", roles: ["approve"] }]);
  assert.deepEqual(watch.pinnedIn("steve-jobs", noteId), [], "nothing pinned for a bot it doesn't wait on");
  inbox.close("workhorse", { noteId, note: SHEET }, { reason: "won't do" });
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:brief"]);
  assert.equal(pinnedWords(watch.pinnedIn("workhorse", noteId), SHEET), `lifecycle step "Write the brief" (brief) of inbox-steps is pinned and can't be closed or dismissed. Only the step moving to done (by, at, link), or an approval in its approved column, in ${SHEET} clears it.`);
  assert.match(pinnedWords(watch.pinnedIn("urkel", noteId), SHEET), /Only an approval in its approved column of projects\/inbox-steps\/lifecycle\.csv clears it/);
  save(psheet(BLOCKED.replace('"blocked"', '"done"')));
  assert.deepEqual(watch.pinnedIn("workhorse", noteId), [], "the step moving to done clears it");
});

test("a parked step is open but holds the steps after it: nothing is current while it leads", () => {
  const steps = lifecycleSteps(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,parked,Steve Jobs,,Dec 14 backlog review,", "code,Code complete,blocking,Workhorse,,,waiting,,,,"));
  assert.equal(steps[0].state, "parked", "parked is a state of its own, not read as waiting");
  assert.deepEqual(currentSteps(steps), [], "a parked first step holds the rest");
  const run = lifecycleSteps(sheet("brief,Write the brief,blocking,Steve Jobs,,,done,,,,", "ux,UX review,verification,Urkel,,,waiting,,,,", "qa,QA,verification,Bug Basher,,,parked,,,waiting on Dec 14,", "a11y,Accessibility,verification,Urkel,,,waiting,,,,"));
  assert.deepEqual(currentSteps(run).map((step) => step.id), ["ux"], "a verification run stops at a parked step");
});

test("a parked row doesn't pin anyone; a waiting row still does", { skip }, () => {
  const { inbox, watch, save, rows } = world({ pinned: true });
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,waiting,,,,", "code,Code complete,blocking,Workhorse,,,waiting,,,,"));
  const noteId = rows.byPath(SHEET).noteId;
  assert.equal(watch.pinnedIn("steve-jobs", noteId).length, 1, "a waiting row pins its owner");
  assert.equal(watch.pinnedIn("urkel", noteId).length, 1, "and its approver");
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,parked,Steve Jobs,2026-12-09 2:30 PM ET,Dec 14 backlog review,", "code,Code complete,blocking,Workhorse,,,waiting,,,,"));
  for (const bot of ["steve-jobs", "urkel", "workhorse"]) {
    assert.deepEqual(watch.pinnedIn(bot, noteId), [], `${bot} is not pinned by a parked step or the steps it holds`);
    assert.equal(inbox.check(bot).length, 0, `${bot}'s queue has no row for it`);
  }
  save(sheet("brief,Write the brief,blocking,Steve Jobs,Urkel,,waiting,,,,", "code,Code complete,blocking,Workhorse,,,waiting,,,,"));
  assert.equal(watch.pinnedIn("steve-jobs", noteId).length, 1, "unparked, it pins again");
});


test("a step waiting on a person whose assistant is Tex is an ask on them, flagged as reaching nobody no more, and clears as the sheet moves", { skip }, () => {
  const { sql, inbox, watch, save, properties } = world();
  properties.set("areas/people/ada.md", { kind: "person", delegate: "Tex" });
  const open = () => sql.exec("SELECT thread, owed_by, due_at FROM ws_obligations WHERE receipt IS NULL ORDER BY thread").toArray().map((row) => ({ ...row }));
  const step = "assign,Work assigned,blocking,Steve Jobs,Ada,2026-12-09 9:00 AM ET,active,,,,";
  save(sheet(step));
  assert.deepEqual(open(), [{ thread: "lifecycle:assign", owed_by: "@ada", due_at: Date.parse("2026-12-09T14:00:00.000Z") }]);
  assert.equal(inbox.check("grok-bot").length, 0);
  assert.deepEqual(watch.unknown(), []);
  save(sheet(step, ""));
  assert.equal(open().length, 1, "saved again, still one");
  save(sheet(`${step}Ada`));
  assert.deepEqual(open(), []);
});

test("a project moved to archive/ with an open step leaves its owner's queue, by the sheet's save or by a sweep", { skip }, () => {
  for (const how of ["save", "sweep"]) {
    const { inbox, watch, save, sql } = world();
    save(sheet("qa,QA,verification,Steve Jobs,,,failed,,,,"));
    assert.equal(inbox.check("steve-jobs").length, 1, "the open step is in the queue");
    const moved = "archive/inbox-steps/lifecycle.csv";
    sql.exec("UPDATE ws_rows SET path = ? WHERE path = ?", moved, SHEET);
    if (how === "save") watch.saved({ path: moved, text: sheet("qa,QA,verification,Steve Jobs,,,skipped,,,,") });
    else assert.deepEqual(watch.stale(), [], "an archived sheet is not read again");
    assert.equal(inbox.check("steve-jobs").length, 0, `${how}: the archived project's row is gone`);
  }
});

test("graph routes a builder, delegate and position independently, respecting holds and closure", { skip }, () => {
  const { save, properties, inbox } = world();
  const project = "projects/inbox-steps/about.md";
  properties.set(project, { builder: "Workhorse" });
  properties.set("organization/positions/designer/about.md", { actor: "Urkel" });
  const csv = [
    "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
    "mix,Mix,work,builder,30,ready,,,clear,,",
    "listen,Listen,review,subagent:cto,5,failed,mix,,OK,,",
    "venue,Venue,decision,@ada,5,pending,,,signed,,",
    "art,Art,work,position:designer,20,pending,,,approved,,",
    "book,Book,work,@ada,5,blocked,,missing budget,paid,,",
  ].join("\n");
  save(csv);
  assert.deepEqual(keys(inbox.check("workhorse")), ["lifecycle:book", "lifecycle:mix"]);
  assert.deepEqual(keys(inbox.check("urkel")), ["lifecycle:art"]);
  assert.deepEqual(keys(inbox.check("grok-bot")), ["lifecycle:venue"]);
  properties.set(project, { status: "finished", builder: "Workhorse" });
  save(csv);
  assert.deepEqual(keys(inbox.check("workhorse")), []);
  assert.deepEqual(keys(inbox.check("urkel")), []);
});

test("an existing review request never dispatches a duplicate", () => {
  const [review] = lifecycleSteps("id,step,assignee,depends_on,type,state,blocked_by,evidence\na,Check,subagent:cto,,review,waiting,,", "Ava");
  assert.match(review.prompt, /Check the existing request/);
});

test("named graph assignments stay executable in the runner without transferring the project", { skip }, async () => {
  const { stepMarks } = await import("../src/projects/objectRules.js");
  const { save, properties, watch, inbox } = world();
  properties.set("projects/inbox-steps/about.md", { builder: "Workhorse", assignee: "Workhorse" });
  const mark = stepMarks({}, name => ({ assignee: "Workhorse", holds: name === "workhorse" }));
  async function task(bot) {
    const items = watch.describe(bot, inbox.check(bot));
    mark(bot, items);
    const answer = await botCheckAnswer({ treeFacts: noCard, objectBots: { check: async () => ({ items, cursor: 1, previousAt: null }) } },
      bot, async () => ({ content: [] }), NOW, async () => [{ bot, name: bot }], { work: true });
    return JSON.parse(answer.content[0].text).tasks[0];
  }
  save([
    "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
    "art,Art,work,Urkel,10,ready,,,saved,,",
    "ask,Ask,decision,@ada,5,pending,,,signed,,",
    "book,Book,work,builder,5,blocked,,missing budget,paid,,",
  ].join("\n"));
  assert.equal((await task("urkel")).disposition, "actionable");
  assert.equal((await task("grok-bot")).disposition, "review");
  assert.equal((await task("workhorse")).disposition, "actionable");
  save(sheet("art,Art,blocking,Urkel,,,active,,,,"));
  assert.equal((await task("urkel")).disposition, "waiting");
});

test("a human decision reaches the person and delegate once, updates in place, then releases dependent work", { skip }, async () => {
  const { save, properties, watch, inbox, sql, tick } = world();
  properties.set("projects/inbox-steps/about.md", { builder: "Workhorse" });
  const csv = [
    "id,step,type,assignee,state,depends_on,blocked_by,done_when,instructions,evidence",
    "choice,Artwork,decision,@ada,ready,,,Design selected,Which cover should we print?,",
    "run,Print,work,builder,pending,choice,,Printed,Send file,",
  ].join("\n");
  const open = () => sql.exec("SELECT rowid, * FROM ws_obligations WHERE receipt IS NULL").toArray();
  save(csv);
  const [request] = open();
  assert.equal(request?.owed_by, "@ada");
  assert.equal(request.thread, "lifecycle:choice");
  const { queuedStep } = await import("../src/projects/objectRules.js");
  assert.equal(watch.request(request).expects, "decision");
  assert.match(watch.request(request).topic, /Which cover should we print\?/);
  assert.equal(watch.request({ ...request, owed_by: "@kim" }), null);
  assert.equal(queuedStep(appDb(sql), "grok-bot", request.note_id, request.thread), true);
  assert.equal(queuedStep(appDb(sql), "billy", request.note_id, request.thread), false);
  assert.equal(inbox.check("workhorse").length, 0);
  const task = () => watch.describe("grok-bot", inbox.check("grok-bot"))[0];
  assert.equal(task().expects, "decision");
  tick(1000);
  assert.equal(save(csv.replace("cover", "photo")).added, 0);
  assert.deepEqual(open().map(r => r.rowid), [request.rowid]);
  assert.match(watch.request(request).topic, /Which photo/);
  assert.equal(inbox.check("grok-bot").length, 1);
  tick(1000);
  save(csv.replace("ready", "done"));
  assert.deepEqual(open(), []);
  assert.equal(watch.request(request), null);
  assert.equal(inbox.check("grok-bot").length, 0);
  const [print] = watch.describe("workhorse", inbox.check("workhorse"));
  assert.equal(print.expects, "work");
  assert.equal(print.thread, "lifecycle:run");
});

test("review asks require a verdict, failures ask the builder for work", { skip }, async () => {
  const { save, inbox, watch, properties } = world();
  properties.set("projects/inbox-steps/about.md", { builder: "Workhorse" });
  const review = "id,step,type,assignee,state,depends_on,blocked_by,done_when,instructions,evidence\nr,Listen,review,subagent:sound,ready,,,Checked,Listen,";
  const step = () => watch.describe("workhorse", inbox.check("workhorse"))[0];
  save(review);
  assert.equal(step().expects, "approval");
  save(review.replace("ready", "failed"));
  assert.equal(step().expects, "work");
  assert.equal(inbox.check("workhorse").length, 1);
});

test("a person without any delegate receives a direct lifecycle ask", { skip }, () => {
  const { properties, save, watch, sql } = world();
  properties.set("areas/people/ada.md", { kind: "person" });
  save(sheet("assign,Venue,blocking,Ada,,,active,,,,"));
  assert.deepEqual(watch.unknown(), []);
  assert.equal(sql.exec("SELECT owed_by FROM ws_obligations WHERE receipt IS NULL").toArray()[0].owed_by, "@ada");
});

test("a named person without a delegate is the sole waiting target", { skip }, () => {
  const { save, properties, sql, inbox } = world({ waitingOn: true });
  properties.set("areas/people/ada.md", { kind: "person" });
  save(HEAD + ",waiting_on\nqa,QA,verification,Workhorse,Urkel,,ready,,,,,@ada");
  assert.deepEqual(sql.exec("SELECT owed_by FROM ws_obligations WHERE receipt IS NULL").toArray().map(r => r.owed_by), ["@ada"]);
  for (const bot of ["workhorse", "urkel"]) assert.equal(inbox.check(bot).length, 0);
});
