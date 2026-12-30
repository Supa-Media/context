// Which app owns which gateway folder, and who may reach into whose (SUPA-542;
// docs/decisions/app-and-console/gateway-app-folders.md).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => name.endsWith(".js"));

/** Every relative import in the gateway, as `{from, to}` paths under `src/`. */
const imports = files.flatMap((from) => {
  const source = readFileSync(new URL(from, SRC), "utf8");
  return [...source.matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["'](\.[^"']+)["']/g)]
    .map(([, spec]) => ({ from, to: new URL(spec, new URL(from, SRC)).href.slice(SRC.href.length) }));
});
const between = (from, to) => [...new Set(imports.filter((one) => one.from.startsWith(from) && one.to.startsWith(to)).map((one) => one.from))].sort();

test("the import scan reads the gateway", () => {
  assert.ok(between("apps/bindings/", "projects/").includes("apps/bindings/save.js"));
  assert.ok(imports.some((one) => one.from === "tools/projectAuthority.js" && one.to === "approvals/authorityAction.js"), "a dynamic import counts");
});

test("organization, approvals, areas and asks never reach into Projects", () => {
  for (const folder of ["organization/", "approvals/", "areas/", "asks/"]) {
    assert.ok(files.some((name) => name.startsWith(folder)), folder);
    assert.deepEqual(between(folder, "projects/"), [], folder);
  }
});

test("an approval reaches a project's step only through the app binding", () => {
  const users = imports.filter((one) => one.to === "projects/decisionWriteback.js").map((one) => one.from);
  assert.deepEqual(users, ["apps/bindings/decisions.js"]);
});

// Its own check of a step is still kept with the other tools. This list only shrinks.
test("the gateway's tools ask Projects about a note only through the app binding", () => {
  assert.deepEqual(between("tools/", "projects/"), ["tools/notes/seatCheck.js"]);
  assert.deepEqual(between("orient/", "projects/"), []);
  assert.deepEqual(between("queryExtensions.js", "projects/"), []);
});

// This list only shrinks.
test("Projects reaches into another app's folder only from the offline rehearsal", () => {
  const owned = ["organization/", "approvals/", "areas/", "asks/"];
  const users = Object.fromEntries(owned.map((folder) => [folder, between("projects/", folder)]));
  assert.deepEqual(users, {
    "organization/": [],
    "approvals/": ["projects/routingReplay.js"],
    "areas/": [],
    "asks/": [],
  });
});

// The workspace object ends with nothing about projects in it. What still reads a Projects file is listed, and only shrinks.
const PROJECTS_IN_STORE = /^workspaceStore\/(project[A-Z]\w*|ownedProjects|assigneeRoutes|lifecycle[A-Z]\w*|ownSteps|shareWork)\.js$/;

test("the workspace object reads Projects' files only where this list says", () => {
  assert.ok(files.filter((name) => PROJECTS_IN_STORE.test(name)).length > 0, "the pattern still names Projects' files");
  const users = imports.filter((one) => /^workspaceStore[./]/.test(one.from) && !PROJECTS_IN_STORE.test(one.from) && PROJECTS_IN_STORE.test(one.to));
  assert.deepEqual([...new Set(users.map((one) => one.from))].sort(), [
    "workspaceStore.js",
    "workspaceStore/askCloses.js",
    "workspaceStore/asks/forPerson.js",
    "workspaceStore/asks/rules.js",
    "workspaceStore/botSpend.js",
    "workspaceStore/facts.js",
    "workspaceStore/flashCharge.js",
    "workspaceStore/loginRuns.js",
    "workspaceStore/mailRows/asks.js",
    "workspaceStore/serve.js",
    "workspaceStore/serveBotCheck.js",
    "workspaceStore/serveMachines.js",
  ]);
  assert.deepEqual(users.filter((one) => one.from === "workspaceStore.js").map((one) => one.to), ["workspaceStore/projectStalls.js"]);
  // Everything else reaches the object through the one list of apps with work in it.
  assert.deepEqual(imports.filter((one) => one.to === "workspaceStore/projectObject.js").map((one) => one.from), ["apps/bindings/object.js"]);
});
