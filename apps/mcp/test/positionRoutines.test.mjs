// A position's routines (`src/workspaceStore/positionRoutines.js`; Dev, 2026-12-21: routines belong to positions now
// that the org chart seats bots, and nothing hardcodes one): a note under the seat's folder goes to whoever holds it.
import test from "node:test";
import assert from "node:assert/strict";
import { areaRoutinesWatch } from "../src/workspaceStore/areaRoutines.js";
import { isPositionFolder, positionHolderBot, positionRoutineOf } from "../src/workspaceStore/positionRoutines.js";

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

const SEAT = "organization/positions/cto";
const ROUTINE = `${SEAT}/routines/daily/sweep.md`;
const DAILY = "---\nat: 9:00 am\n---\nSweep the engineering backlog.\n";
const props = (value) => JSON.stringify({ properties: value });

test("a position routine is a note in the seat's own folder, one level under the positions folder", () => {
  assert.deepEqual({ ...positionRoutineOf(ROUTINE), cadence: undefined }, { area: SEAT, folder: "daily", name: "sweep", cadence: undefined });
  assert.equal(positionRoutineOf(`${SEAT}/lessons/routines/daily/x.md`), null);
  assert.equal(positionRoutineOf("organization/areas/devops/routines/daily/x.md"), null);
  assert.equal(positionRoutineOf(`${SEAT}/routines/daily/picture.png`), null);
  assert.equal(isPositionFolder(SEAT), true);
  assert.equal(isPositionFolder("organization/areas/devops"), false);
});

test("the seat's holder is its actor, else its holder; a person's seat or an empty one is nobody", () => {
  assert.equal(positionHolderBot(props({ kind: "bot", holder: "Torvalds", actor: "torvalds" })), "torvalds");
  assert.equal(positionHolderBot(props({ kind: "bot", holder: "Torvalds" })), "Torvalds");
  assert.equal(positionHolderBot(props({ kind: "human", holder: "Sam", actor: "sam" })), null);
  assert.equal(positionHolderBot(props({ holder: "@seyi" })), null);
  assert.equal(positionHolderBot(props({ holder: "Tex" })), null);
  assert.equal(positionHolderBot(props({})), null);
  assert.equal(positionHolderBot("not json"), null);
});

function world() {
  let clock = Date.parse("2026-12-21T12:00:00.000Z");
  const notes = new Map([["r1", { path: ROUTINE, text: DAILY }]]);
  const seat = { kind: "bot", holder: "Torvalds", actor: "torvalds" };
  const cards = new Map([
    ["bots/seyi/torvalds/about.md", { bot: "grok", holder: "Torvalds", mail_name: "torvalds", belongs_to: "@seyi" }],
    ["bots/seyi/forge/about.md", { bot: "grok", holder: "Forge", mail_name: "forge", belongs_to: "@seyi" }],
  ]);
  const told = [];
  const rows = {
    filesUnder: (prefix) => [...notes].filter(([, note]) => note.path.startsWith(prefix)).map(([noteId, note]) => ({ path: note.path, noteId })),
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null),
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const all = () => new Map([[`${SEAT}/about.md`, seat], ...cards]);
  const facts = {
    props: ({ paths }) => ({ served: true, props: paths.filter((path) => all().has(path)).map((path) => ({ path, sealed: false, props: props(all().get(path)) })) }),
  };
  // No Areas folder at all: a position's routines run without one.
  const routines = areaRoutinesWatch(durableSql(), { rows, objects, facts, findAreasRoot: () => null, tell: (message) => told.push(message), defer: (work) => work(), now: () => clock });
  return { told, routines, seat, at: (iso) => (clock = Date.parse(iso)) };
}

test("a due position routine goes to the bot holding the seat, and follows the seat when it changes hands", { skip }, () => {
  const w = world();
  assert.deepEqual(w.routines.run(), []);
  w.at("2026-12-21T14:00:05.000Z");
  assert.deepEqual(w.routines.run(), [{ path: ROUTINE, outcome: "sent" }]);
  assert.deepEqual(w.told, [{ type: "routine", bot: "torvalds", area: SEAT, note: ROUTINE, from: "context" }]);
  // The seat is handed over: the next run goes to the new holder, with nothing renamed in the routine.
  w.seat.holder = "Forge";
  w.seat.actor = "forge";
  w.at("2026-12-22T14:00:05.000Z");
  assert.deepEqual(w.routines.run(), [{ path: ROUTINE, outcome: "sent" }]);
  assert.equal(w.told.at(-1).bot, "forge");
});

test("a position routine for a person's seat is sent to nobody", { skip }, () => {
  const w = world();
  w.seat.kind = "human";
  w.routines.run();
  w.at("2026-12-21T14:00:05.000Z");
  assert.deepEqual(w.routines.run(), [{ path: ROUTINE, outcome: "no_bot" }]);
  assert.deepEqual(w.told, []);
});
