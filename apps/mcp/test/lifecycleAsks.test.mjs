// Lifecycle steps in the bots' inboxes (`src/workspaceStore/lifecycleAsks.js`, @supa projects/lifecycle-inbox-tasks,
// signed off 2026-12-08): each open step of a project's lifecycle.csv is an ask in the inbox of whoever it waits on,
// until the sheet moves it. Fake values only.
//
// Sabotage: drop `queue?.add?.(...)` from `lifecycleAsks.js` → "an approver's row" fails; drop the `delegateOfPrincipal`
// branch of `inboxOf` → "a person reaches their delegate" fails; drop the `ws_lifecycle_unknown` insert → "a name with
// no inbox" fails; drop `NOT (${LIFECYCLE_KEYS})` from `botInbox.js` `prune` → "survives 14 days" fails; drop
// `!isLifecycleRow(row) &&` from `answeredIn`, or both the filter and the `NOT` in `close` → "a close does not clear it" fails.
// Waiting on (SUPA-207, `CONTEXT_LIFECYCLE_WAITING_ON`): drop the `blockedOn` branch of `saved` → "a step waiting on someone
// leaves its owner" fails; drop `+waiting` from `modeNow` → "turning the flag on re-reads" fails; drop the `unknown.push` for
// `waiting_on` → "a waiting_on name with no inbox" fails; drop the `waiting` branch of `botCheck.js` `lifecycleLine` → "the line" fails.
// Pinned (phase 2, `CONTEXT_LIFECYCLE_PINNED`): drop `ownerOnlyWhenBlocked: pinnedOn()` → "a blocked step asks only its
// owner" fails; drop the `mode` check in `stale` → "turning the flag on re-reads" fails; return [] from `pinnedIn` →
// "a close is refused" fails; drop the PINNED branch of `botCheck.js` `lifecycleLine` → "the unblock note" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { currentSteps, waitsOn, lifecycleAsksWatch, shortWords, unblockNote, lifecycleSteps, noInboxWords, projectOfLifecycle } from "../src/workspaceStore/lifecycleAsks.js";
import { botInbox, BOT_INBOX_KEPT_MS, MAX_PER_BOT } from "../src/workspaceStore/botInbox.js";
import { askStates, LOOP_LIMIT_MS, withAskStates } from "../src/workspaceStore/askStates.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { sweepLifecycles } from "../src/orient/lifecycleSweep.js";
import { pinnedWords } from "../src/tools/notes/mailClose.js";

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
  const files = new Map();
  const rows = {
    byPath: (path) => {
      const row = sql.exec("SELECT note_id, etag FROM ws_rows WHERE path = ? AND gone = 0", path).toArray()[0];
      return row ? { noteId: row.note_id, path, etag: row.etag } : null;
    },
    byNoteId: (id) => {
      const row = sql.exec("SELECT path FROM ws_rows WHERE note_id = ? AND gone = 0", id).toArray()[0];
      return row ? { path: row.path } : null;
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
  const watch = lifecycleAsksWatch(sql, { rows, facts, inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", pinned: () => flag.pinned, waitingOn: () => flag.waitingOn, now });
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

test("a person reaches their delegate seat, the line saying for whom", { skip }, async () => {
  const { inbox, watch, save, tick } = world();
  save(sheet("brief,Write the brief,blocking,Steve Jobs,,,done,Steve Jobs,2026-12-08 9:00 PM ET,,", "assign,Work assigned,blocking,Steve Jobs,Ada; Kimberly,2026-12-09 10:00 AM ET,active,,,,"));
  tick(2 * 60 * 60 * 1000);
  const grok = watch.describe("grok-bot", inbox.check("grok-bot"));
  assert.equal(grok.length, 1);
  assert.deepEqual(grok[0].lifecycle.via, ["Ada"]);
  assert.deepEqual(grok[0].lifecycle.roles, ["approve"]);
  assert.equal(inbox.check("billy").length, 1, "a person named by their aka reaches their delegate too");
  const store = { objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
  const text = (await botCheckAnswer(store, "Grok Bot", null, NOW + 2 * 60 * 60 * 1000, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(text, /lifecycle step "Work assigned" \(assign\) of inbox-steps: approve for Ada \(you are their delegate\), waiting 4h, due Wed Dec 9 10:00 AM ET: projects\/inbox-steps\/lifecycle.csv/);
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

test("a stored no-inbox row is checked again on read: a pre-split owner cell and a name given a card since (SUPA-201)", { skip }, () => {
  const { sql, watch, save } = world();
  save(sheet("brief,Write the brief,blocking,Stev Jobs,Urkel,,active,,,,"));
  const [{ note_id: noteId }] = sql.exec("SELECT note_id FROM ws_lifecycle_unknown").toArray();
  // As #549 found them: one row holding the whole cell, from a save before owners were split on ";".
  sql.exec("INSERT INTO ws_lifecycle_unknown (note_id, step, name, path, step_name) VALUES (?, 'brief', 'Steve Jobs; Urkel', ?, 'Write the brief')", noteId, SHEET);
  sql.exec("INSERT INTO ws_lifecycle_unknown (note_id, step, name, path, step_name) VALUES (?, 'brief', 'Urkel; Nobody Here', ?, 'Write the brief')", noteId, SHEET);
  assert.deepEqual(watch.unknown(), [
    { path: SHEET, step: "brief", stepName: "Write the brief", name: "Stev Jobs" },
    { path: SHEET, step: "brief", stepName: "Write the brief", name: "Nobody Here" },
  ]);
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
  assert.equal(await sweepLifecycles(store), 1);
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
  const store = { objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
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
  const store = { objectBots: { check: async () => ({ previousAt: NOW, items: grok }) } };
  const text = (await botCheckAnswer(store, "Grok Bot", null, NOW + 60 * 60 * 1000, async () => [{ bot: "grok-bot", name: "Grok Bot" }])).content[0].text;
  assert.match(text, /lifecycle step "Live" \(live\) of inbox-steps: waiting on you for Ada \(you are their delegate\)/);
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
  const { sql, transact, save, inbox } = world({ runner });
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
  const store = { sql, transact, areaRoutines: { inbox } };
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
  const { sql, transact, save, inbox, tick } = world({ runner });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  const step = (state) => sheet(`code,Build,blocking,Workhorse; Urkel,,,${state},,,,`);
  save(step("blocked"));
  for (const bot of ["workhorse", "urkel"]) inbox.read(bot, { noteId: "n-1", note: SHEET }, NOW);
  enabled = true;
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  assert.equal(bootstrapDocs({ sql, transact, areaRoutines: { inbox } }, NOW), 0);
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
  const { sql, transact, save, inbox } = world({ runner, waitingOn: true });
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT)");
  sql.exec("CREATE TABLE ws_doc_asks (note_id TEXT, bot TEXT, key TEXT)");
  save(wsheet(LIVE("Ada").replace("active", "blocked")));
  save(wsheet(LIVE("Kim").replace("active", "waiting")), "projects/other/lifecycle.csv");
  enabled = true;
  const { bootstrapDocs } = await import("../src/workspaceStore/bootstrapDocs.js");
  assert.equal(bootstrapDocs({ sql, transact, areaRoutines: { inbox } }, NOW), 2);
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
  const { sql, transact, save, inbox } = world({ runner });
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
  const store = { sql, transact, areaRoutines: { inbox }, objects };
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
