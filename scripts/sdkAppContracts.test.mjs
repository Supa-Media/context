// Each app's part of the Tex contract is a copy of what its package says (`app-contracts.mjs`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COPIES, appContracts, staleContracts, writeContracts } from "./app-contracts.mjs";
import { BINDINGS, REMOVALS, removeApp } from "./without-app.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "app-contracts-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const part of ["packages/shared/src/texContract", "packages/shared/src/texShared"]) cpSync(join(ROOT, part), join(root, part), { recursive: true });
  mkdirSync(join(root, "packages/projects"));
  for (const file of ["actions.cjs", "contract.cjs"]) cpSync(join(ROOT, "packages/projects", file), join(root, "packages/projects", file));
  return root;
}
const actionsOf = (root) => require(join(root, "packages/shared/src/texContract/toolActions.cjs"));

test("the copies are what the packages say", () => {
  assert.deepEqual(staleContracts(), []);
  assert.deepEqual(Object.keys(appContracts()), ["projects/actions.cjs", "projects/contract.cjs", "index.cjs"]);
});

test("a change in a package, a change in a copy and a file left behind are all named", (t) => {
  const root = fixture(t);
  assert.deepEqual(staleContracts(root), []);
  appendFileSync(join(root, "packages/projects/contract.cjs"), "// changed\n");
  appendFileSync(join(root, COPIES, "index.cjs"), "// changed\n");
  writeFileSync(join(root, COPIES, "projects/old.cjs"), "");
  assert.deepEqual(staleContracts(root), ["index.cjs", "projects/contract.cjs", "projects/old.cjs"]);
  writeContracts(root);
  assert.deepEqual(staleContracts(root), []);
});

test("a contract may not import what Tex does not have, however it is written", (t) => {
  const root = fixture(t);
  const path = join(root, "packages/projects/contract.cjs");
  const was = readFileSync(path, "utf8");
  for (const line of ['require("../shared/src/sheetCsv.cjs");', 'require("node:fs",\n);', 'require(/* x */ "node:fs");', 'require("node:" + "fs");', "import('yjs');", "require('../shared/src/texShared/fileKinds.cjs');"]) {
    writeFileSync(path, `${was}${line}\n`);
    assert.throws(() => appContracts(root), /may import something Tex's copy/, line);
  }
  writeFileSync(path, `${was}require("../shared/src/texShared/fileKinds.cjs");\n`);
  assert.doesNotThrow(() => appContracts(root));
});

test("the contract offers an app's actions, and loses exactly those with the app", (t) => {
  const root = fixture(t);
  const names = (contract) => Object.entries(contract.ACTIONS).flatMap(([family, table]) => Object.keys(table).map((name) => `${family}.${name}`));
  const whole = names(actionsOf(root));
  const bare = fixture(t);
  rmSync(join(bare, "packages/projects"), { recursive: true });
  writeContracts(bare);
  const left = names(actionsOf(bare));
  assert.deepEqual(whole.filter((name) => !left.includes(name)), ["write.open_project", "write.seat_check", "manage.project_ids"]);
  assert.ok(left.length > 50);
});

test("taking the app out of a checkout writes the contract without it", (t) => {
  const root = fixture(t);
  const { projects } = REMOVALS;
  for (const part of [BINDINGS, "apps/mobile/package.json", ...Object.keys(projects.registers)]) cpSync(join(ROOT, part), join(root, part), { recursive: true });
  for (const folder of projects.folders) mkdirSync(join(root, folder), { recursive: true });
  removeApp(root, "projects");
  assert.deepEqual(staleContracts(root), []);
  assert.deepEqual(Object.keys(appContracts(root)), ["index.cjs"]);
});
