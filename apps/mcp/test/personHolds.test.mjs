// A project that waits on a person with a mailbox is given to them, and comes back to the bot that passed it
// (`packages/projects/object/projectHandoff.js`, `projectLimits.js`, `assigneeRoutes.js`; Seyi, 2026-12-26). Fake values only.
//
// Sabotage: return null from `reachedPerson` → "a block on a person" fails; `[passer, …]` dropped from `above` in
// `projectLimits.js` → "a quiet day" fails; the "answered" line dropped from `standsStill` → "once they answer" fails;
// `r.by != 'note'` dropped from `assigneeAnswer` → "moving the line" fails; `projectAsk` dropped → "says what" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { seedSeats } from "./orgSeats.mjs";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { aboutSaved } from "../src/projects/objectRules.js";
import { assigneeAnswer } from "../src/projects/objectRules.js";
import { askOf } from "../src/workspaceStore/mailRows/asks.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { handOverLine } from "../src/orient/heldWork.js";
import { refusedFor } from "../src/projects/objectRules.js";
import { projectHolders } from "../src/projects/objectRules.js";
import { LOOK_MS, projectLimits } from "../src/projects/objectRules.js";
import { AWAY_MS } from "../src/projects/rules.js";

const T0 = Date.parse("2026-12-26T14:00:00Z");
const PATH = "projects/p/about.md";
const BOTS = ["worker", "lead"];
const factsOf = (notes) => ({ props: ({ paths }) => ({ props: paths.filter((path) => notes[path]).map((path) => ({ path, props: JSON.stringify({ properties: notes[path] }) })) }) });

function world() {
  const { sql } = durableSqlite();
  const w = { clock: T0, at: T0, soon: [], props: { status: "in progress", assignee: "worker" } };
  const now = () => w.clock;
  const isBot = (name) => BOTS.includes(name);
  const holders = projectHolders(appDb(sql), { props: () => w.props, projectsRoot: () => "projects", nameOf: (name) => (isBot(name) ? name : null), now });
  const limits = projectLimits(appDb(sql), {
    held: () => [{ noteId: "n1", path: PATH, holder: w.props.assignee }],
    passedAt: holders.since, passedBy: holders.passedBy, answered: (noteId, since) => assigneeAnswer(appDb(sql), noteId, since),
    savedAt: () => w.at, isBot, lastCheck: () => w.clock, ladder: () => ["lead"], soon: (bot) => w.soon.push(bot), now,
  });
  const store = { projectHandoff: true, isOn: () => true, soon: (bot) => w.soon.push(bot), props: () => w.props, projectHolders: holders, projectLimits: limits, rows: { byNoteId: () => ({ path: PATH }) }, lifecycleAsks: { treeChanged() {} } };
  const save = (assignee) => {
    w.props.assignee = assignee;
    w.at = w.clock;
    aboutSaved(store, { noteId: "n1", path: PATH });
  };
  save("worker");
  return Object.assign(w, { sql, save, tick: (ms) => (w.clock += ms), run: () => limits.run(), raised: () => limits.raisedNow()("n1", w.props.assignee) });
}

test("a block on a person with a mailbox is refused, by handle, card name or position, with how to hand it over", () => {
  const { sql } = durableSqlite();
  seedSeats(sql, [{ id: "pos-8", name: "Sales lead", title: "Sales lead", kind: "human", actor: "acct-nora", handle: "nora" }]);
  const store = {
    db: appDb(sql), projectHandoff: true, isOn: () => true, areasRoot: () => "areas", bots: () => ({ cardOf: () => null }),
    facts: factsOf({ "areas/people/nora.md": { kind: "person", name: "Nora Quill" }, "areas/people/ben.md": { kind: "person" } }),
    rows: { filesUnder: () => [{ path: "areas/people/nora.md" }, { path: "areas/people/ben.md" }] },
    lifecycleAsks: { unreached: (names) => names.filter((name) => name !== "@nora") },
  };
  Object.assign(store, objectPeople(store));
  for (const on of ["@nora", "Nora Quill (the sign-up test)", "Sales lead", "pos-8"]) assert.equal(refusedFor(store, "worker", on), "@nora", on);
  for (const on of ["@ben", "an outside site", "Friday"]) assert.equal(refusedFor(store, "worker", on), null, on);
  assert.match(handOverLine("@nora"), /^Hand it over: .*set assignee: nora and ask:/);
});

test("a block on a bot written as a person is refused as one on the bot, unless a person here has that name", () => {
  const { sql } = durableSqlite();
  const cards = new Map(["Lead", "Ben"].map((name) => [name.toLowerCase(), { path: `bots/nora/${name.toLowerCase()}/about.md`, props: { bot: name, mail_name: name.toLowerCase() } }]));
  const cardOf = (name) => cards.get(String(name).toLowerCase()) ?? null;
  const store = {
    db: appDb(sql), projectHandoff: true, isOn: () => true, areasRoot: () => "areas", bots: () => ({ cardOf, cardOfMail: cardOf }),
    facts: factsOf({ "areas/people/ben.md": { kind: "person" } }), rows: { filesUnder: () => [{ path: "areas/people/ben.md" }] },
    lifecycleAsks: { unreached: (names) => names },
  };
  Object.assign(store, objectPeople(store));
  assert.deepEqual(["lead", "@lead", "@Lead", "@ben", "@nobody"].map((on) => refusedFor(store, "worker", on)), ["lead", "lead", "lead", null, null]);
  assert.equal(refusedFor(store, "lead", "@lead"), null, "itself");
  assert.equal(refusedFor({ ...store, ...objectPeople({ ...store, areasRoot: () => null }), areasRoot: () => null }, "worker", "@lead"), null, "the people here can't be read");
});

test("a person's project comes back to the bot that passed it once they answer, with their words", () => {
  const w = world();
  w.save("nora");
  const owed = obligations(w.sql);
  owed.open({ source: "comment", noteId: "n1", thread: "assignee", owedBy: "@nora", at: w.clock });
  w.tick(LOOK_MS);
  w.run();
  assert.equal(w.raised(), null, "still theirs");
  const [{ id }] = w.sql.exec("SELECT id FROM ws_obligations").toArray();
  owed.settle(id, { by: "acct-nora", kind: "close", at: w.clock });
  w.sql.exec("UPDATE ws_obligation_receipts SET reason = 'Worked first time'");
  w.tick(LOOK_MS);
  w.run();
  assert.deepEqual([w.raised().to, w.soon.at(-1)], ["worker", "worker"]);
  assert.match(w.raised().ask, /^nora settled what this waited on: "Worked first time"\. Take it on/);
  w.save("worker");
  assert.equal(w.raised(), null, "a save ends it");
});

test("after a quiet day it goes to the bot that passed it, before anyone above it, also through a second person", () => {
  const w = world();
  w.save("nora");
  w.save("ben");
  w.tick(AWAY_MS);
  w.run();
  assert.equal(w.raised(), null, "not at a day");
  w.tick(LOOK_MS);
  w.run();
  assert.equal(w.raised().to, "worker");
});

test("moving the line to someone else is nobody's answer", () => {
  const w = world();
  w.save("nora");
  const owed = obligations(w.sql);
  owed.open({ source: "comment", noteId: "n1", thread: "assignee", owedBy: "@nora", at: w.clock });
  w.tick(1);
  owed.receipt({ source: "comment", noteId: "n1", thread: "assignee", by: "note", kind: "resolve", at: w.clock });
  assert.equal(assigneeAnswer(appDb(w.sql), "n1", T0), null);
});

test("the ask says what the person is asked, after the project's title", () => {
  const notes = { [PATH]: { title: "Sign-up", ask: "Connect a real Gmail\n and say if it worked" } };
  const { sql } = durableSqlite();
  const ctx = { sql, store: { facts: factsOf(notes) }, judge: { sees: () => true }, comments: new Map([["n1", []]]), reader: { actors: ["@nora"], botNamed: () => null }, uses: () => PATH, id: (value) => value };
  const row = { ref: 1, source: "comment", note_id: "n1", thread: "assignee", owed_by: "@nora", power: null, via: "holder", opened_at: T0, due_at: null };
  const topic = () => askOf(ctx, { path: PATH, seat: null }, row, T0).topic;
  assert.equal(topic(), "Sign-up: Connect a real Gmail and say if it worked");
  delete notes[PATH].ask;
  assert.equal(topic(), "Sign-up");
});
