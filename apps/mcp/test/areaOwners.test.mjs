// Which gateway files are Areas', and what they may take from Bots and Organization (SUPA-553;
// docs/decisions/app-and-console/areas-apart.md, "The gateway's half"). An import is read from the source; the last three
// tests run Areas' files with no Organization handed in.
//
// Sabotage, confirmed: `seatNames` imported in `orient/area.js`, and `metricLine` in `tools/notes/botSettings.js`, each fail the
// import test for it; `positions?.` made `positions.` in `areaRoutines.js` fails the last.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { PrivacyOverrides } from "../src/privacy/engine.js";
import { WITHOUT_ORG as NO_CHART, areaAnswer } from "../src/orient/area.js";
import { WITHOUT_ORG, setAreaSettings } from "../src/tools/notes/areaSettings.js";
import { areaRoutinesOf } from "../src/workspaceStore/areaRoutines.js";
import { FINANCE, RULES, said, world } from "./setAreaWorld.mjs";

const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => name.endsWith(".js"));

/** Areas' files; the rest of what an area answers with is the tool's (`setArea.js`), the object's (`routinesWatch.js`) or orient's. */
const AREAS = [
  "areas/rules.js",
  "orient/area.js",
  "orient/areaContext.js",
  "orient/areaMetrics.js",
  "orient/areaProjects.js",
  "orient/areaWork.js",
  "tools/notes/areaPulse.js",
  "tools/notes/areaSettings.js",
  "tools/notes/attachProjects.js",
  "workspaceStore/areaRoutines.js",
];
const BOTS = /^(botOrder|botRunner)\/|^(tools\/notes|workspaceStore|orient|http)\/bot[A-Z]|^orient\/judgeBotCard/;
const ORGANIZATION = /^organization\/|^orient\/(areaOrg|authorityPreview|orgGuide|texSeat)\.js|^tools\/notes\/personSeat\.js|^workspaceStore\/(org|position|cutOver|actorLinks|commentRoles)/;

const importsOf = (from) =>
  [...readFileSync(new URL(from, SRC), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["'](\.[^"']+)["']/g)].map(([, spec]) => new URL(spec, new URL(from, SRC)).href.replace(SRC.href, ""));
const crossings = (from, to) => from.flatMap((file) => importsOf(file).filter(to).map((taken) => `${file} takes ${taken}`));

test("the lists name files that are there", () => {
  assert.deepEqual(AREAS.filter((name) => !files.includes(name)), []);
  assert.ok(files.filter((name) => BOTS.test(name)).length > 40);
  assert.ok(crossings(["orient/areaOrg.js", "workspaceStore/routinesWatch.js", "tools/notes/setArea.js"], (name) => ORGANIZATION.test(name)).length >= 5, "the scan sees what hands Organization in");
});

test("Areas takes nothing from Organization: it is handed what it needs", () => {
  assert.deepEqual(crossings(AREAS, (name) => ORGANIZATION.test(name)), []);
});

test("every answer about an area is handed Organization's part", () => {
  const calls = files.filter((name) => name !== "orient/area.js").flatMap((name) => readFileSync(new URL(name, SRC), "utf8").split("\n").filter((line) => /\b(areaAnswer|holderAnswer|areaSeatsSection|rosterAnswer)\(/.test(line)).map((line) => [name, line.trim()]));
  assert.ok(calls.length >= 7, "the scan sees them");
  assert.deepEqual(calls.filter(([, line]) => !line.includes("AREA_ORG")), []);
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

test("with no Organization, an area's routine is still sent, and a position's never", { skip: DatabaseSync === null ? "node:sqlite is not in this Node" : false }, () => {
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
  const notes = ["areas/finance/routines/daily/close.md", "organization/positions/cfo/routines/daily/audit.md"];
  let clock = Date.parse("2026-12-21T12:00:00.000Z");
  const told = [];
  const routines = areaRoutinesOf(sql, {
    rows: { filesUnder: (prefix) => notes.filter((path) => path.startsWith(prefix)).map((path) => ({ path, noteId: path })) },
    objects: { get: () => ({ body: new TextEncoder().encode("---\nat: 9:00 am\n---\nClose the day.\n") }) },
    facts: { props: () => ({ props: [{ props: JSON.stringify({ properties: { owner: "ledger" } }) }] }) },
    tell: (message) => void told.push(message.note),
    work: { bots: { mailOf: (bot) => bot }, holderOf: () => "ledger", capIn: () => null, usedAt: () => 0, dropOldUse: () => {}, inbox: { add: () => {} } },
    positions: null,
    areasRoot: () => "areas",
    arm: () => {},
    defer: (work) => work(),
    now: () => clock,
  });
  assert.deepEqual(routines.run(clock), []);
  clock += 86_400_000;
  assert.deepEqual(routines.run(clock), [{ path: notes[0], outcome: "sent" }]);
  assert.deepEqual(told, [notes[0]]);
  assert.deepEqual(routines.state(() => true, clock).map(({ path }) => path), [notes[0]]);
});
