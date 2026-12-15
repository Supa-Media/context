import test from "node:test";
import assert from "node:assert/strict";

import capabilities from "../../../packages/shared/src/texContract/capabilities.cjs";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { STAFF_ONLY_TOOLS } from "../src/tools/registry.js";
import { PROJECT_AUTHORITY_PATH } from "../src/http/projectAuthorityRoute.js";
import { MACHINE_APP_PATHS } from "../src/machines/appRoutes.js";

const { CAPABILITIES, CANT_WHERE, WORKAROUND_KINDS, coveredActions, coveredAppRoutes } = capabilities;

// The agent-first rule (CLAUDE.md, "no feature is buttons-only"; Dev2, 2026-11-08, "One capability list everywhere"):
// every action a person can reach through Context, and every app route that changes their computers, is on the
// capability list the contract carries (`texContract/capabilities.cjs`), or a can't on it says the way around it.
// Tex's own commands, group words and the words it is told about each line are checked in Tex's repository.

/** Every Context action a person can get Tex to run, with the tool that carries it. */
function contextActions() {
  const all = new Map();
  // A staff tool (`STAFF_ONLY_TOOLS`) is never Tex's, so it is nothing a person can get Tex to do.
  for (const family of ["write", "manage", "send"]) {
    for (const [name, entry] of Object.entries(ACTIONS[family])) if (!STAFF_ONLY_TOOLS.has(entry.tool)) all.set(`${family}.${name}`, entry.tool);
  }
  return all;
}

test("every Context action is on the capability list", () => {
  const listed = coveredActions();
  const missing = [...contextActions().keys()].filter((name) => !listed.has(name));
  assert.deepEqual(missing, [], `add a line (or an action to a line) to Tex's capability list, then bump the contract, for: ${missing.join(", ")}`);
});

test("the list names each action once, and every write and manage action it names exists", () => {
  const known = contextActions();
  const seen = new Set();
  for (const entry of CAPABILITIES) {
    assert.equal(typeof entry.name, "string");
    for (const name of entry.actions) {
      assert.ok(!seen.has(name), `${name} is on two lines`);
      seen.add(name);
      // `send.*` also carries Tex's own send actions, which Context does not define, so only write and manage are checked here.
      if (/^(write|manage)\./.test(name)) assert.ok(known.has(name), `${entry.name}: ${name} is not a Context action any more`);
    }
  }
});

// Dev2, 2026-11-08: a list of what Tex can't do, where, and the way around it, kept with the capability it waits on.
test("every can't says where, and hands a way around it of a known kind", () => {
  const cants = CAPABILITIES.flatMap((entry) => (entry.cant ?? []).map((cant) => ({ entry, cant })));
  assert.ok(cants.length >= 10, "the list carries the can'ts");
  for (const { entry, cant } of cants) {
    assert.ok(Object.hasOwn(CANT_WHERE, cant.where), `${entry.name}: where is one of ${Object.keys(CANT_WHERE).join(", ")}`);
    assert.ok(typeof cant.what === "string" && cant.what.length > 0, `${entry.name}: what can't be done`);
    assert.ok(WORKAROUND_KINDS.includes(cant.workaround?.kind), `${entry.name}: a workaround kind`);
    assert.ok(typeof cant.workaround.text === "string" && cant.workaround.text.length > 0, `${entry.name}: a workaround`);
  }
});

test("the project authority route is covered with a human handoff", () => {
  const entry = CAPABILITIES.find((item) => item.actions.includes("manage.project_authority"));
  assert.ok(entry?.appRoutes.includes(PROJECT_AUTHORITY_PATH));
  assert.ok(entry.cant.some((item) => item.workaround.kind === "app_path"));
});

// Agent-first (`docs/decisions/texting-assistant/computer-setup.md`): every app route that changes a person's computers
// is on a line Tex can do, or on a can't that hands the way around it. A new route on no line fails here.
test("every computer app route is something Tex can do, or a can't with its way around", () => {
  const covered = coveredAppRoutes();
  const missing = [...MACHINE_APP_PATHS].filter((route) => !covered.has(route));
  assert.deepEqual(missing, [], `give Tex these, or add a can't with the way around it, on Tex's capability list: ${missing.join(", ")}`);
  const routes = new Set([...MACHINE_APP_PATHS, PROJECT_AUTHORITY_PATH]);
  for (const route of covered.keys()) assert.ok(routes.has(route), `${covered.get(route)}: ${route} is not an app route any more`);
});
