// Lifecycle steps in the bots' inboxes (`src/workspaceStore/lifecycleAsks.js`, @supa projects/lifecycle-inbox-tasks,
// signed off 2026-12-08): each open step of a project's lifecycle.csv is an ask in the inbox of whoever it waits on,
// until the sheet moves it. Fake values only.
//
// Sabotage: drop `queue?.add?.(...)` from `lifecycleAsks.js` → "an approver's row" fails; drop the `delegateOfPrincipal`
// branch of `inboxOf` → "a person reaches their delegate" fails; drop the `ws_lifecycle_unknown` insert → "a name with
// no inbox" fails; drop `NOT (${LIFECYCLE_KEYS})` from `botInbox.js` `prune` → "survives 14 days" fails; drop
// `!isLifecycleRow(row) &&` from `answeredIn`, or both the filter and the `NOT` in `close` → "a close does not clear it" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { currentSteps, lifecycleAsksWatch, lifecycleSteps, noInboxWords, projectOfLifecycle } from "../src/workspaceStore/lifecycleAsks.js";
import { botInbox, BOT_INBOX_KEPT_MS, MAX_PER_BOT } from "../src/workspaceStore/botInbox.js";
import { askStates, withAskStates } from "../src/workspaceStore/askStates.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { sweepLifecycles } from "../src/orient/lifecycleSweep.js";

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

function world() {
  const { sql } = durableSqlite();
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
  const facts = {
    props: ({ paths }) => ({ props: paths.filter((path) => PEOPLE.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: PEOPLE.get(path) }) })) }),
  };
  const now = () => clock;
  const states = askStates(sql, { bots: () => bots, facts, areasRoot: () => "areas", rows, now });
  const inbox = withAskStates(botInbox(sql, { rows, now }), states, sql, { rows, now });
  const watch = lifecycleAsksWatch(sql, { rows, facts, inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", now });
  let version = 0;
  const save = (text, path = SHEET) => {
    version += 1;
    const held = rows.byPath(path);
    if (held === null) sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES (?, ?, ?, 'file', ?)", `r-${path}`, `n-${files.size + 1}`, path, `e${version}`);
    else sql.exec("UPDATE ws_rows SET etag = ? WHERE path = ?", `e${version}`, path);
    files.set(path, text);
    return watch.saved({ path, text });
  };
  return { sql, inbox, watch, save, files, rows, tick: (ms) => (clock += ms) };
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
