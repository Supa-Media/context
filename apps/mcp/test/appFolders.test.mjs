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

test("organization, approvals and asks never reach into Projects", () => {
  for (const folder of ["organization/", "approvals/", "asks/"]) {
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
  const owned = ["organization/", "approvals/", "asks/"];
  const users = Object.fromEntries(owned.map((folder) => [folder, between("projects/", folder)]));
  assert.deepEqual(users, {
    "organization/": [],
    "approvals/": ["projects/routingReplay.js"],
    "asks/": [],
  });
});

// The workspace object holds nothing about projects: what Projects does inside it is `projects/object/`.
test("the workspace object holds none of Projects' files and reads none", () => {
  assert.ok(files.includes("projects/object/projectObject.js"));
  assert.deepEqual(files.filter((name) => /^workspaceStore\/(project[A-Z]|projectsOff|ownedProjects|assigneeRoutes|lifecycle[A-Z]|ownSteps|shareWork)/.test(name)), []);
  assert.deepEqual([...between("workspaceStore/", "projects/"), ...between("workspaceStore.js", "projects/")], []);
});

test("what Projects does inside the object is reached through the lists of apps", () => {
  // The three routes beside them serve the Projects List itself. This list only shrinks.
  assert.deepEqual([...new Set(imports.filter((one) => one.to.startsWith("projects/object/") && !one.from.startsWith("projects/")).map((one) => one.from))].sort(), [
    "apps/bindings/asks.js",
    "apps/bindings/facts.js",
    "apps/bindings/object.js",
    "live/folderNotesRoute.js",
    "live/indexHealth.js",
    "live/projectListRoute.js",
  ]);
});
