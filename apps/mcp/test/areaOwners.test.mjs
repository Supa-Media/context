// Which gateway files are Areas', and what they may take from Bots and Organization (SUPA-553;
// docs/decisions/app-and-console/areas-apart.md, "The gateway's half"). An import is read from the source; the last three
// tests run Areas' files with no Organization handed in.
//
// Sabotage, confirmed: `seatNames` imported in `areas/area.js`, and `metricLine` in `tools/notes/botSettings.js`, each fail the
// import test for it;
// `areas/area.js` imported by `orient/tool.js` fails "only the app bindings"; a source left out of `routineClock.js` `run` fails
// the last two.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { PrivacyOverrides } from "../src/privacy/engine.js";
import { WITHOUT_ORG as NO_CHART, areaAnswer } from "../src/areas/area.js";
import { WITHOUT_ORG, setAreaSettings } from "../src/areas/areaSettings.js";
import { routineSources } from "../src/apps/bindings/routines.js";
import { areaRoutineSource } from "../src/areas/routineSource.js";
import { positionRoutineSource } from "../src/organization/object/positionRoutines.js";
import { routineClock } from "../src/workspaceStore/routineClock.js";
import { FINANCE, RULES, said, world } from "./setAreaWorld.mjs";

const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => name.endsWith(".js"));

/** Areas' folder. Working a metric out (`orient/areaMetrics.js`) is Context's: the Data page asks for it too. */
const AREAS = files.filter((name) => name.startsWith("areas/"));
const BOTS = /^(botOrder|botRunner)\/|^(tools\/notes|workspaceStore|orient|http)\/bot[A-Z]|^orient\/judgeBotCard/;
const ORGANIZATION = /^organization\/|^orient\/(areaOrg|authorityPreview|orgGuide|texSeat)\.js|^tools\/notes\/personSeat\.js|^workspaceStore\/(org|position|cutOver|actorLinks|commentRoles)/;

const importsOf = (from) =>
  [...readFileSync(new URL(from, SRC), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["'](\.[^"']+)["']/g)].map(([, spec]) => new URL(spec, new URL(from, SRC)).href.replace(SRC.href, ""));
const crossings = (from, to) => from.flatMap((file) => importsOf(file).filter(to).map((taken) => `${file} takes ${taken}`));

test("the lists name files that are there", () => {
  assert.ok(AREAS.length >= 9 && AREAS.includes("areas/area.js"));
  assert.ok(files.filter((name) => BOTS.test(name)).length > 40);
  assert.ok(crossings(["orient/areaOrg.js", "workspaceStore/routinesWatch.js", "tools/notes/setArea.js"], (name) => ORGANIZATION.test(name)).length >= 5, "the scan sees what hands Organization in");
});

test("Areas takes nothing from Organization: it is handed what it needs", () => {
  assert.deepEqual(crossings(AREAS, (name) => ORGANIZATION.test(name)), []);
});

test("every answer about an area is handed Organization's part", () => {
  const calls = files.filter((name) => !name.startsWith("areas/")).flatMap((name) => readFileSync(new URL(name, SRC), "utf8").split("\n").filter((line) => /ofAreas\(store, "\w+"\)|await brief\(/.test(line)).map((line) => [name, line.trim()]))
    .filter(([name]) => name !== "tools/notes/setArea.js");
  assert.equal(calls.length, 7, "six in orient and the routine's brief");
  assert.deepEqual(calls.filter(([, line]) => !line.includes("AREA_ORG")), []);
});

test("only the app bindings reach into Areas", () => {
  assert.deepEqual(crossings(files.filter((name) => !name.startsWith("areas/")), (name) => name.startsWith("areas/")).sort(), [
    "apps/bindings/actions.js takes areas/stopping.js",
    "apps/bindings/notes.js takes areas/stopping.js",
    "apps/bindings/parts.js takes areas/parts.js",
    "apps/bindings/routines.js takes areas/routineSource.js",
  ]);
});

test("Bots take nothing from Areas", () => {
  assert.deepEqual(crossings(files.filter((name) => BOTS.test(name)), (name) => AREAS.includes(name) || name === "tools/notes/setArea.js"), []);
});

test("with no Organization, an area still names its owner and who acts for them", async () => {
  const { store } = await world({ "areas/finance/about.md": FINANCE.replace("metric:", "delegate: Ledger\nmetric:") });
  const answer = said(await areaAnswer(store, "team", RULES, new PrivacyOverrides(), "areas/finance", { org: NO_CHART }));
  assert.match(answer, /- Owner: @nora/);
  assert.match(answer, /- Acts for the owner: Ledger/);
  assert.match(answer, /- Metric: Old number · target 5/);
});

test("with no Organization, an area's owner and its bot are still set, and the same words refused", async () => {
  const { store, props } = await world({ "areas/finance/about.md": FINANCE });
  const at = { store, scope: "team", rules: RULES, overrides: new PrivacyOverrides(), area: "areas/finance", root: "areas" };
  assert.deepEqual(await setAreaSettings(at, { owner: "@sam", delegate: "Tex" }, WITHOUT_ORG), { done: ["areas/finance: set owner, delegate"] });
  assert.equal((await props("areas/finance/about.md")).delegate, "Tex");
  assert.match(said((await setAreaSettings(at, { delegate: "@nora" }, WITHOUT_ORG)).refused), /only a bot or Tex acts for an area's owner/);
});

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}

/** The clock over two routine notes, an area's and a position's, with the sources it is given. */
function clockOf(sources) {
  let at = Date.parse("2026-12-21T12:00:00.000Z");
  const notes = ["areas/finance/routines/daily/close.md", "organization/positions/cfo/routines/daily/audit.md"];
  const told = [];
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => statement.all(...binds) };
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  // The object makes this one, for more than the routines (`routinesWatch.js`).
  sql.exec("CREATE TABLE ws_area_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  const work = { bots: { mailOf: (bot) => bot }, mailName: (bot) => bot, holderOf: () => "ledger", capIn: () => null, usedAt: () => 0, dropOldUse: () => {}, inbox: { add: () => {} } };
  const routines = routineClock(sql, {
    rows: { filesUnder: (prefix) => notes.filter((path) => path.startsWith(prefix)).map((path) => ({ path, noteId: path })) },
    objects: { get: () => ({ body: new TextEncoder().encode("---\nat: 9:00 am\n---\nClose the day.\n") }) },
    facts: { props: () => ({ props: [{ props: JSON.stringify({ properties: { owner: "ledger", holder: "auditor" } }) }] }) },
    tell: (message) => void told.push(`${message.bot}: ${message.note}`),
    work,
    sources: sources(work),
    arm: () => {},
    defer: (job) => job(),
    now: () => at,
  });
  return {
    told,
    wake: () => routines.wake(),
    nextDay: () => routines.run((at += 86_400_000)),
    start: () => routines.run(at),
    paths: () => routines.state(() => true, at).map(({ path }) => path),
  };
}
const areas = (work) => areaRoutineSource({ areasRoot: () => "areas", work });
const positions = (work) => positionRoutineSource({ seatActorAt: () => null, work });

const noSqlite = { skip: DatabaseSync === null ? "node:sqlite is not in this Node" : false };

test("with no Organization, an area's routine is still sent, and a position's never", noSqlite, () => {
  const clock = clockOf((work) => [areas(work)]);
  assert.deepEqual(clock.start(), []);
  assert.deepEqual(clock.nextDay(), [{ path: "areas/finance/routines/daily/close.md", outcome: "sent" }]);
  assert.deepEqual(clock.told, ["ledger: areas/finance/routines/daily/close.md"]);
  assert.deepEqual(clock.paths(), ["areas/finance/routines/daily/close.md"]);
});

test("with no Areas, a position's routine is still sent, and an area's never", noSqlite, () => {
  const clock = clockOf((work) => [positions(work)]);
  assert.deepEqual(clock.start(), []);
  assert.ok(clock.wake() > 0, "one is waiting");
  assert.deepEqual(clock.nextDay(), [{ path: "organization/positions/cfo/routines/daily/audit.md", outcome: "sent" }]);
  assert.deepEqual(clock.told, ["auditor: organization/positions/cfo/routines/daily/audit.md"]);
});

test("Areas, which answers for any folder left, is asked last", () => {
  const made = routineSources.map(({ source }) => source({ areasRoot: () => "areas", work: {} }));
  assert.deepEqual(made.map((source) => source.owns("no/such/folder")), [...made.slice(1).map(() => false), true]);
});

test("with neither, nothing is sent and the object is never woken for it", noSqlite, () => {
  const clock = clockOf(() => []);
  assert.deepEqual([clock.start(), clock.nextDay(), clock.paths(), clock.wake()], [[], [], [], null]);
});
