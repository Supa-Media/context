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

test("only the app bindings reach into Projects", () => {
  const users = imports.filter((one) => one.to.startsWith("projects/") && !one.from.startsWith("projects/")).map((one) => one.from);
  assert.ok(users.length > 0, "the scan sees them");
  assert.deepEqual(users.filter((name) => !name.startsWith("apps/bindings/")), []);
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

test("the gateway's tools ask Projects about a note only through the app binding", () => {
  assert.deepEqual(between("tools/", "projects/"), []);
  assert.deepEqual(between("orient/", "projects/"), []);
  assert.deepEqual(between("queryExtensions.js", "projects/"), []);
});

test("no statement outside Projects names a table Projects keeps", () => {
  const PACKAGE = new URL("../../../packages/projects/object/", import.meta.url);
  const made = readdirSync(PACKAGE).flatMap((name) => [...readFileSync(new URL(name, PACKAGE), "utf8").matchAll(/CREATE TABLE IF NOT EXISTS (ws_\w+)/g)].map(([, table]) => table));
  const tables = [...new Set(made)];
  assert.ok(tables.length >= 16 && tables.includes("ws_lifecycle_asks"), `the scan sees them: ${tables}`);
  const outside = files.filter((name) => !name.startsWith("projects/"));
  assert.deepEqual(outside.filter((name) => new RegExp(`\\b(${tables.join("|")})\\b`).test(readFileSync(new URL(name, SRC), "utf8"))), []);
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

// Everything Projects' folder still takes from the gateway beyond the app side of it (`apps/`). Projects can't leave whole
// while it reaches these: each goes when a helper handed in through `apps/` replaces it, or its rule moves into
// `packages/projects`. This list only shrinks.
test("what Projects takes from inside the gateway is listed", () => {
  const inside = (name) => files.includes(name) && !/^(projects|apps)\//.test(name);
  const taken = imports.filter((one) => one.from.startsWith("projects/") && inside(one.to)).map((one) => one.to);
  assert.deepEqual([...new Set(taken)].sort(), [
    "approvals/decisionRoute.js",
    "approvals/dependencyReplay.js",
    "tools/notes/seatSubagent.js",
  ]);
});

// The workspace object holds nothing about projects: what Projects does inside it is `packages/projects/object/`.
test("the workspace object holds none of Projects' files and reads none", () => {
  assert.ok(files.includes("projects/projectObject.js"));
  assert.deepEqual(files.filter((name) => /^workspaceStore\/(project[A-Z]|projectsOff|ownedProjects|assigneeRoutes|lifecycle[A-Z]|ownSteps|shareWork)/.test(name)), []);
  assert.deepEqual([...between("workspaceStore/", "projects/"), ...between("workspaceStore.js", "projects/")], []);
});

test("what Projects does inside the object is reached through the lists of apps", () => {
  assert.deepEqual([...new Set(imports.filter((one) => /^projects\/project(Asks|Facts|Object)\.js$/.test(one.to)).map((one) => one.from))].sort(), [
    "apps/bindings/asks.js",
    "apps/bindings/facts.js",
    "apps/bindings/object.js",
  ]);
});

// The object hands an app its database and helpers (`apps/objectDb.js`, `apps/objectHost.js`). An app package imports nothing
// of the gateway's (`scripts/sdkAppRemoval.test.mjs`), so what is left to hold is that none asks for the object itself.
test("Projects' part of the object is handed the database and never holds the object's own", () => {
  const PACKAGE = new URL("../../../packages/projects/object/", import.meta.url);
  const own = readdirSync(PACKAGE);
  const code = (url) => readFileSync(url, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/"[^"\n]*"/g, "");
  assert.ok(own.includes("projectObject.js"), "the scan sees them");
  assert.deepEqual(own.filter((name) => /\b(sql|store)\b/.test(code(new URL(name, PACKAGE)))), []);
  assert.match(code(new URL("workspaceStore/obligations.js", SRC)), /\bsql\b/, "the scan sees code");
});
