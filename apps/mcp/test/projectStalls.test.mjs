// The project stall alert (`packages/projects/rules/projectTimeline.js`, `projectStalls.js`; agent mail v2, change 10): a
// project with no update before its next dated step alerts its owner, then that owner's principal's dead-letter owner,
// never a person and never across principals. Fake values only.
//
// Sabotage: drop the `since` floor in `projectStalls.js` → "steps late before launch alert nobody" fails; let
// `ownerRoute` answer a person's handle as the bot → "a person owner is reached through their delegate" fails; drop
// `mayRead` → "nobody is told of a project their person can't open" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { isResting, nextStepAfter, ownerWords, projectSteps, stalledStep } from "../src/projects/rules.js";
import { parseDue } from "../src/workspaceStore/dueWords.js";
import { projectStallWatch, STALL_ESCALATE_MS } from "../src/projects/objectRules.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";

/** The watch with the people its own bots and facts say. */
const stallWatch = (db, given) => projectStallWatch(db, { ...given, people: objectPeople(given).people });

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

test("a due time that names its zone is read in it, summer and winter; one with none stays Eastern", () => {
  for (const day of ["2026-12-24", "2026-07-04"]) {
    const at = Date.parse(`${day}T15:00:00Z`);
    for (const words of [`${day}T15:00:00Z`, `${day}T15:00Z`, `${day}T15:00:00.000Z`, `${day} 15:00 UTC`, `${day} 3:00 PM UTC`, `${day}T15:00:00+00:00`, `${day}T10:00:00-05:00`, `${day}T20:30+0530`, `${day}T15:00:00Z (proposed)`]) {
      assert.equal(parseDue(words), at, words);
    }
  }
  assert.equal(parseDue("2026-12-24T15:00:00"), Date.parse("2026-12-24T20:00:00Z"), "no zone is Eastern");
  assert.equal(parseDue("2026-07-04 15:00"), Date.parse("2026-07-04T19:00:00Z"), "no zone, summer time");
  assert.equal(parseDue("2026-12-24 10:00-1100"), Date.parse("2026-12-24T15:00:00Z"), "a range of times is no offset");
  assert.equal(parseDue("2026-12-24"), Date.parse("2026-12-25T04:59:00Z"), "a day alone");
});

test("due times are read in Eastern Time, a day alone at its end, and words that are no date are skipped", () => {
  assert.equal(parseDue("2026-12-05 2:10 PM ET"), Date.parse("2026-12-05T19:10:00Z"));
  assert.equal(parseDue("2026-12-06 12:00 AM ET"), Date.parse("2026-12-06T05:00:00Z"));
  assert.equal(parseDue("2026-12-06 12:30 PM"), Date.parse("2026-12-06T17:30:00Z"));
  assert.equal(parseDue("2026-07-04 9:00 AM ET"), Date.parse("2026-07-04T13:00:00Z"), "summer time");
  assert.equal(parseDue("2026-12-09 10:00 AM ET (proposed)"), Date.parse("2026-12-09T15:00:00Z"));
  assert.equal(parseDue("2026-12-09"), Date.parse("2026-12-10T04:59:00Z"));
  assert.equal(parseDue("2026-12-09 18:00"), Date.parse("2026-12-09T23:00:00Z"));
  for (const words of ["after review", "Sun Dec 6 1:00 AM", "", "2026-13-01", "2026-12-06 13:00 PM"]) assert.equal(parseDue(words), null, words);
});

const ABOUT = (owner, status = "in progress", steps = []) =>
  `---\nstatus: ${status}\nowner: ${owner}\n---\n\n## Timeline\n\`\`\`csv\nstep,owner,due\n${steps.map(([step, due]) => `"${step}",${owner},${due}`).join("\n")}\n\`\`\`\n\n# Project\n`;

test("a timeline's dated steps, and the next one after an update", () => {
  const steps = projectSteps(ABOUT("Ops Bot", "in progress", [["plan, first", "2026-12-06 9:00 AM ET"], ["review", "after the plan"], ["ship", "2026-12-06 1:00 PM ET"]]));
  assert.deepEqual(steps.map((each) => each.step), ["plan, first", "ship"]);
  assert.equal(nextStepAfter(steps, Date.parse("2026-12-06T15:00:00Z")).step, "ship");
  assert.equal(stalledStep(steps, Date.parse("2026-12-06T13:00:00Z"), Date.parse("2026-12-06T14:30:00Z")).step, "plan, first");
  assert.equal(stalledStep(steps, Date.parse("2026-12-06T13:00:00Z"), Date.parse("2026-12-06T13:30:00Z")), null);
  assert.deepEqual(projectSteps("# No timeline\n\n```csv\nstep,due\nx,2026-12-06\n```\n"), []);
  // A csv under another heading is not the timeline's.
  assert.deepEqual(projectSteps("## Timeline\n\nSee below.\n\n## Costs\n```csv\nstep,due\nx,2026-12-06\n```\n"), []);
  assert.equal(isResting("done"), true);
  assert.equal(isResting("Paused until Monday"), true);
  assert.equal(isResting("in progress"), false);
  assert.equal(ownerWords("Steve Jobs (co-owner Bug Basher)"), "Steve Jobs");
  assert.equal(ownerWords("@kim"), "@kim");
});

const CARDS = {
  "ops-bot": { slug: "ops-bot", path: "areas/bots/nora/ops-bot/about.md", ownerFolder: "nora", props: { holder: "Ops Bot", bot: "ops" } },
  keeper: { slug: "keeper", path: "areas/bots/nora/keeper/about.md", ownerFolder: "nora", props: { holder: "Keeper", bot: "keeper" } },
  "kim-helper": { slug: "kim-helper", path: "areas/bots/kim/kim-helper/about.md", ownerFolder: "kim", props: { holder: "Kim Helper", bot: "helper" } },
};
const PEOPLE = {
  "areas/people/nora.md": { kind: "person", delegate: "Ops Bot", dead_letter: "Keeper" },
  "areas/people/kim.md": { kind: "person", delegate: "Kim Helper" },
};
const LAUNCH = Date.parse("2026-12-06T12:00:00Z");

function world({ readers = ["@nora", "@kim"] } = {}) {
  const notes = new Map();
  const props = new Map(Object.entries(PEOPLE));
  const told = [];
  let clock = LAUNCH;
  const { sql } = durableSqlite();
  projectsOnHere(sql);
  const rows = {
    byNoteId: (id) => (notes.has(id) ? { noteId: id, path: notes.get(id).path, at: notes.get(id).at } : null),
    byPath: () => null,
    filesUnder: (prefix) => [...notes].filter(([, note]) => note.path.startsWith(prefix)).map(([id, note]) => ({ noteId: id, path: note.path, at: note.at })),
  };
  const inbox = botInbox(sql, { rows, now: () => clock });
  const byName = (name) => CARDS[String(name).toLowerCase().replace(/\s+/g, "-")] ?? null;
  const steps = { nextDue: () => undefined, firstOpen: () => undefined };
  const watch = stallWatch(appDb(sql), {
    rows,
    steps: () => steps,
    noteText: (id) => notes.get(id)?.text ?? null,
    facts: { props: ({ paths }) => ({ props: paths.filter((path) => props.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props.get(path) }) })) }) },
    bots: () => ({ cardOf: byName, cardOfMail: byName }),
    inbox: () => inbox,
    sees: (who) => readers.includes(who),
    tell: (message) => told.push(message),
    projectsRoot: () => "projects",
    areasRoot: () => "areas",
    defer: () => {},
    now: () => clock,
  });
  const write = (id, path, owner, status, steps, savedAt = clock, extra = {}) => {
    const text = ABOUT(owner, status, steps);
    notes.set(id, { path, text, at: savedAt });
    props.set(path, { status, owner, ...extra });
  };
  const save = (id, path, owner, status, steps) => {
    write(id, path, owner, status, steps);
    watch.noted(`notes/${id}.md`, { changed: true });
    watch.drain();
  };
  return { sql, told, inbox, watch, steps, write, save, at: (ms) => (clock = ms), tick: (ms) => (clock += ms), now: () => clock };
}

const ET = (hhmm) => `2026-12-06 ${hhmm} ET`;

test("steps late before launch alert nobody", { skip }, () => {
  const { told, write, watch } = world();
  // Last saved the evening before, with a step due overnight: late before this watch ran.
  write("p1", "projects/old/about.md", "Ops Bot", "in progress", [["plan", ET("1:00 AM")]], Date.parse("2026-12-05T23:00:00Z"));
  watch.run();
  assert.equal(told.length, 0);
});

test("a stalled project alerts its owner bot once, then its principal's dead-letter owner an hour on", { skip }, () => {
  const { told, inbox, write, watch, at } = world();
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")], ["ship", ET("2:00 PM")]]);
  // Before the step: nothing, and the alarm is armed for the step's time.
  assert.equal(watch.run(), Date.parse("2026-12-06T13:00:00Z"));
  assert.equal(told.length, 0);
  at(Date.parse("2026-12-06T13:01:00Z"));
  watch.run();
  assert.deepEqual(told.map((each) => [each.bot, each.note, each.from]), [["ops-bot", "projects/launch/about.md", "context"]]);
  assert.equal(inbox.check("ops-bot").length, 1);
  watch.run();
  assert.equal(told.length, 1, "once per step");
  at(Date.parse("2026-12-06T13:01:00Z") + STALL_ESCALATE_MS);
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot", "keeper"]);
  watch.run();
  assert.equal(told.length, 2);
});

test("a save answers the alerts and stops the escalation", { skip }, () => {
  const { told, inbox, write, save, watch, at, now } = world();
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  at(Date.parse("2026-12-06T13:05:00Z"));
  watch.run();
  assert.equal(inbox.check("ops-bot").length, 1);
  at(now() + 10 * 60_000);
  save("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  assert.equal(inbox.check("ops-bot").length, 0);
  at(now() + STALL_ESCALATE_MS);
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot"]);
});

// Sabotage: let `scan` or `wake` run while off, or use `since` in place of `floor` → fails here.
test("off: nothing is read or sent, a project still has its holder, and back on no old step alerts", { skip }, () => {
  const { sql, told, inbox, write, save, watch, at, now } = world();
  const apps = appsOff(sql, { now });
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  write("p2", "projects/later/about.md", "Ops Bot", "in progress", [["plan", ET("9:00 AM")], ["ship", ET("2:00 PM")]]);
  at(Date.parse("2026-12-06T13:01:00Z"));
  watch.run();
  assert.equal(told.length, 1);
  assert.deepEqual(apps.told(["projects"]), ["projects"]);
  assert.deepEqual(apps.told(["projects"]), [], "the same again");
  assert.equal(watch.wake(), null);
  // An hour past the first alert and past the second project's step: no escalation and no new alert.
  at(Date.parse("2026-12-06T14:30:00Z"));
  assert.equal(watch.run(), null);
  assert.equal(told.length, 1);
  assert.equal(watch.owned("ops-bot", () => true).length, 2);
  assert.equal(watch.heldBy("projects/launch/about.md"), "ops-bot");
  // A save still answers the alert already sent.
  save("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  assert.equal(inbox.check("ops-bot").length, 0);
  // Told the same again changes nothing; told it is on, only what falls due from then alerts.
  apps.told(["projects"]);
  apps.told([]);
  assert.equal(watch.wake() <= now(), true);
  watch.run();
  assert.equal(told.length, 1);
  at(Date.parse("2026-12-06T19:01:00Z"));
  watch.run();
  assert.deepEqual(told.map((each) => each.note), ["projects/launch/about.md", "projects/later/about.md"]);
});

test("off and on again: an alert already sent still escalates", { skip }, () => {
  const { sql, told, write, watch, at, now } = world();
  const apps = appsOff(sql, { now });
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  at(Date.parse("2026-12-06T13:01:00Z"));
  watch.run();
  apps.told(["projects"]);
  apps.told([]);
  at(Date.parse("2026-12-06T13:01:00Z") + STALL_ESCALATE_MS);
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot", "keeper"]);
});

// Sabotage: take it back with `clear`, or leave `askAgain` empty → fails here.
test("an alert sent just before Bots went off has its whole hour once Bots is on", { skip }, () => {
  const { sql, told, write, watch, at, now } = world();
  const apps = appsOff(sql, { now });
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  const sent = Date.parse("2026-12-06T13:01:00Z");
  at(sent);
  watch.run();
  apps.told(["bots"]);
  at(sent + 5 * STALL_ESCALATE_MS);
  assert.equal(watch.run(), null, "nothing while it is off");
  apps.told([]);
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot"]);
  at(sent + 6 * STALL_ESCALATE_MS);
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["ops-bot", "keeper"]);
});

test("off takes back only its own alert, and on again it is sent again with a new hour to answer", { skip }, () => {
  const { sql, told, inbox, write, save, watch, at, now } = world();
  const waits = (bot = "ops-bot") => inbox.check(bot).map((each) => each.from ?? each.kind).sort();
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  write("p2", "projects/moved/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  at(Date.parse("2026-12-06T13:01:00Z"));
  watch.run();
  inbox.add({ bot: "ops-bot", noteId: "p1", note: "projects/launch/about.md", kind: "mail", from: "@nora", at: now(), ask: true, addressed: "one", thread: "t1" });
  assert.deepEqual(waits(), ["@nora", "context", "context"]);
  watch.letGo();
  watch.letGo();
  assert.deepEqual(waits(), ["@nora"]);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ws_bot_events WHERE event = 'answered'").toArray()[0].n, 0);
  // One of them moves on meanwhile.
  save("p2", "projects/moved/about.md", "Ops Bot", "in progress", [["ship", ET("11:00 PM")]]);
  at(Date.parse("2026-12-06T18:00:00Z"));
  watch.askAgain();
  watch.askAgain();
  assert.deepEqual(waits(), ["@nora", "context"]);
  assert.deepEqual(told.map((each) => each.note), ["projects/launch/about.md", "projects/moved/about.md", "projects/launch/about.md"]);
  watch.run();
  assert.equal(told.length, 3, "not yet up to the next");
  at(now() + STALL_ESCALATE_MS);
  watch.run();
  assert.deepEqual(told.at(-1).bot, "keeper");
  assert.equal(told.length, 4);
});

test("an app nobody spoke of is at its default, and a list that is no list of names changes nothing", { skip }, () => {
  const apps = appsOff(durableSqlite().sql);
  assert.deepEqual([apps.isOn("projects"), apps.isOn("other")], [false, true]);
  for (const bad of [null, "projects", [1], ["Not A Name"], Array.from({ length: 101 }, () => "a")]) assert.equal(apps.told(bad), null);
  assert.deepEqual([apps.isOn("projects"), apps.isOn("other")], [false, true]);
});

// Sabotage: keep `now()` for an app that was on all along → the first check fails; default to on in `isOn` → the second.
test("told an app is on when it always was, no due work is passed over; an app that starts off is off until told", { skip }, () => {
  const { sql } = durableSqlite();
  const apps = appsOff(sql, { now: () => 500, offAtFirst: (app) => app === "quiet" });
  assert.deepEqual(apps.told([], ["projects"]), [], "nothing changed");
  assert.equal(apps.isOn("projects"), true);
  assert.equal(apps.onSince("projects"), 0);
  assert.equal(apps.isOn("quiet"), false);
  assert.deepEqual(apps.told(["quiet"], ["projects"]), [], "off already");
  assert.deepEqual(apps.told([], ["projects", "quiet"]), ["quiet"]);
  assert.deepEqual([apps.isOn("quiet"), apps.onSince("quiet")], [true, 500]);
  assert.deepEqual(apps.told(["projects"], ["quiet"]), ["projects"]);
  assert.deepEqual(apps.told([], ["quiet", "projects"]), ["projects"]);
  assert.equal(apps.onSince("projects"), 500);
  assert.equal(apps.told(["projects"], ["projects"]), null, "both at once is no answer");
  // Kept as told, whatever the default becomes: a workspace on before its app starts off stays on.
  assert.equal(appsOff(sql, { offAtFirst: () => true }).isOn("projects"), true);
});

test("a person owner is reached through their delegate, never directly, and escalation stays with that person", { skip }, () => {
  const { told, write, watch, at } = world();
  write("p2", "projects/kims/about.md", "@kim", "in progress", [["plan", ET("8:00 AM")]]);
  at(Date.parse("2026-12-06T13:05:00Z"));
  watch.run();
  assert.deepEqual(told.map((each) => each.bot), ["kim-helper"]);
  at(Date.parse("2026-12-06T13:05:00Z") + STALL_ESCALATE_MS);
  watch.run();
  // Kim's dead-letter owner is her delegate, already told: nobody else, and never Nora's Keeper.
  assert.deepEqual(told.map((each) => each.bot), ["kim-helper"]);
});

test("nobody is told of a project their person can't open, and resting projects are left alone", { skip }, () => {
  const { told, write, watch, at } = world({ readers: ["@kim"] });
  write("p1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")]]);
  write("p3", "projects/done/about.md", "@kim", "done", [["plan", ET("8:00 AM")]]);
  write("p4", "projects/backlog/about.md", "@kim", "in progress", [["plan", ET("8:00 AM")]]);
  write("p5", "projects/launch/notes.md", "@kim", "in progress", [["plan", ET("8:00 AM")]]);
  at(Date.parse("2026-12-06T13:05:00Z") + 2 * STALL_ESCALATE_MS);
  watch.run();
  watch.run();
  assert.equal(told.length, 0);
});

// Owned projects in every check-in (`ownedProjects.js`; (Seyi, 2026-12-09), t_pqsp). Sabotage: drop the `isFinished` test
// in `ownedProjects.js` → "finished ones are left out" fails; drop the builder read → "a project it builds" fails; drop
// `sees` → "a project the reader can't open" fails.
test("a bot's check-in lists every unfinished project it owns or builds, soonest due first", { skip }, () => {
  const { write, watch, at } = world();
  const saved = Date.parse("2026-12-06T12:00:00Z");
  write("o1", "projects/launch/about.md", "Ops Bot", "in progress", [["plan", ET("8:00 AM")], ["ship", ET("6:00 PM")]], saved, { priority: "p1" });
  write("o2", "projects/build/about.md", "Steve Jobs", "to do", [], saved, { builder: "Keeper, Ops Bot", due: "2026-12-06 3:00 PM ET" });
  write("o3", "projects/cobuilt/about.md", "Steve Jobs (co-owner Ops Bot)", "paused", [], saved);
  write("o4", "projects/shipped/about.md", "Ops Bot", "finished", [["ship", ET("6:00 PM")]], saved);
  write("o5", "projects/done-late/about.md", "Ops Bot", "Done Dec 8", [], saved);
  write("o6", "projects/others/about.md", "Keeper", "in progress", [["ship", ET("6:00 PM")]], saved);
  write("o7", "projects/launch/notes.md", "Ops Bot", "in progress", [], saved);
  write("o8", "projects/nostatus/about.md", "ops-bot", "", [], saved);
  at(Date.parse("2026-12-06T13:30:00Z"));
  const owned = watch.owned("ops-bot", () => true);
  assert.deepEqual(owned.map((each) => each.path), ["projects/launch/about.md", "projects/build/about.md", "projects/cobuilt/about.md", "projects/nostatus/about.md"]);
  // The next step after the last update: plan (8 AM ET) is still owed, so it is the next due, overdue now.
  assert.equal(owned[0].due, Date.parse("2026-12-06T13:00:00Z"));
  assert.equal(owned[0].step, "plan");
  assert.equal(owned[0].priority, "p1");
  assert.equal(owned[0].role, "owner");
  assert.equal(owned[1].due, Date.parse("2026-12-06T20:00:00Z"));
  assert.equal(owned[1].role, "builder");
  assert.equal(owned[2].status, "paused");
  assert.equal(owned[2].due, null);
  assert.equal(owned[3].status, "");
});

test("a project the reader can't open is not listed", { skip }, () => {
  const { write, watch } = world();
  write("o1", "projects/launch/about.md", "Ops Bot", "in progress", [["ship", ET("6:00 PM")]]);
  assert.equal(watch.owned("ops-bot", () => true).length, 1);
  assert.deepEqual(watch.owned("ops-bot", () => false), []);
  assert.deepEqual(watch.owned("keeper", () => true), []);
});

test("an owned project's next due is its soonest open lifecycle step when that comes first", { skip }, () => {
  const { steps, write, watch } = world();
  write("o1", "projects/launch/about.md", "Ops Bot", "in progress", [["ship", ET("6:00 PM")]]);
  write("o2", "projects/plain/about.md", "Ops Bot", "in progress", []);
  // No lifecycle watch here yet: the timeline's step stands.
  assert.equal(watch.owned("ops-bot", () => true).find((each) => each.path === "projects/launch/about.md").step, "ship");
  const sheets = { "projects/launch/lifecycle.csv": { due: Date.parse("2026-12-06T15:00:00Z"), step_name: "QA" } };
  steps.nextDue = (sheet) => sheets[sheet];
  const owned = watch.owned("ops-bot", () => true);
  const launch = owned.find((each) => each.path === "projects/launch/about.md");
  assert.equal(launch.due, Date.parse("2026-12-06T15:00:00Z"));
  assert.equal(launch.step, "QA");
  // A step with no due time is no due date.
  assert.equal(owned.find((each) => each.path === "projects/plain/about.md").due, null);
  assert.equal(owned[0].path, "projects/launch/about.md");
});

// One holder per project (Dev2, 2026-12-17): a lifecycle sheet's project names its holder, read up the tree.
test("a lifecycle sheet's project holder is its nearest about.md's assignee, by mail name", { skip }, () => {
  const { write, watch } = world();
  write("h1", "projects/launch/about.md", "Steve Jobs", "in progress", [], undefined, { assignee: "Ops Bot" });
  write("h2", "projects/plain/about.md", "Ops Bot", "in progress", []);
  assert.deepEqual(watch.holder("ops-bot", "projects/launch/lifecycle.csv"), { assignee: "Ops Bot", holds: true });
  assert.deepEqual(watch.holder("keeper", "projects/launch/lifecycle.csv"), { assignee: "Ops Bot", holds: false });
  assert.equal(watch.holder("ops-bot", "projects/plain/lifecycle.csv"), null);
  assert.equal(watch.holder("ops-bot", "elsewhere/lifecycle.csv"), null);
  // With no assignee line, its owner is on the hook for it (SUPA-473).
  // The assignee who neither owns nor builds gets the project in its check-in.
  assert.deepEqual(watch.owned("ops-bot", () => true).map((each) => [each.path, each.role, each.holds ?? null]),
    [["projects/launch/about.md", "assignee", true], ["projects/plain/about.md", "owner", true]]);
});

// SUPA-250: backlog projects count in the owned-project list, so an "in progress" backlog project shows as owned work.
test("a bot's owned projects include unfinished projects under projects/backlog", () => {
  const { write, watch } = world();
  const saved = Date.parse("2026-12-06T12:00:00Z");
  write("b1", "projects/backlog/tex-old-picture-replies/about.md", "Ops Bot", "in progress", [], saved);
  write("b2", "projects/backlog/mobile-app/ios-launch/about.md", "Ops Bot", "in progress", [], saved);
  write("b3", "projects/backlog/shipped/about.md", "Ops Bot", "finished", [], saved);
  write("b4", "projects/backlog/about.md", "Ops Bot", "in progress", [], saved);
  const paths = watch.owned("ops-bot", () => true).map((each) => each.path);
  assert.ok(paths.includes("projects/backlog/tex-old-picture-replies/about.md"));
  assert.ok(paths.includes("projects/backlog/mobile-app/ios-launch/about.md"));
  assert.ok(!paths.includes("projects/backlog/shipped/about.md"));
  assert.ok(!paths.includes("projects/backlog/about.md"));
});
