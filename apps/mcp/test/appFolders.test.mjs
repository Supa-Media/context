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

// The object hands an app its database and helpers (`apps/objectDb.js`, `apps/objectHost.js`). A helper that takes the
// object or its database is never imported: it would write a table every app shares.
test("Projects' part of the object is handed the database and never holds the object's own", () => {
  const own = files.filter((name) => name.startsWith("projects/object/"));
  const code = (name) => readFileSync(new URL(name, SRC), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/"[^"\n]*"/g, "");
  // `lifecycleActivity.js` runs in the gateway, over a notes store.
  assert.deepEqual(own.filter((name) => /\b(sql|store)\b/.test(code(name))), ["projects/object/lifecycleActivity.js"]);
  assert.match(code("workspaceStore/obligations.js"), /\bsql\b/, "the scan sees code");
});

// Pure words and dates. This list only shrinks.
test("Projects' part of the object imports only plain functions from it", () => {
  const taken = {};
  const parsed = [];
  for (const from of files.filter((name) => name.startsWith("projects/object/"))) {
    for (const [, names, spec] of readFileSync(new URL(from, SRC), "utf8").matchAll(/^import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/gm)) {
      const to = new URL(spec, new URL(from, SRC)).href.slice(SRC.href.length);
      parsed.push(`${from} ${to}`);
      if (!to.startsWith("workspaceStore/")) continue;
      const file = to.slice("workspaceStore/".length);
      taken[file] ??= new Set();
      for (const name of names.split(",")) if (name.trim() !== "") taken[file].add(name.trim().split(/\s+as\s+/)[0]);
    }
  }
  // The object, what hands an app its part, and any import that doesn't name what it takes.
  const reached = imports.filter((one) => one.from.startsWith("projects/object/") && /^(workspaceStore|apps\/)/.test(one.to));
  assert.ok(reached.length > 20, "the scan sees them");
  assert.deepEqual(reached.filter((one) => !one.to.startsWith("workspaceStore/") || !parsed.includes(`${one.from} ${one.to}`)), []);
  assert.deepEqual(Object.fromEntries(Object.entries(taken).sort().map(([file, names]) => [file, [...names].sort()])), {
    "botMail.js": ["areaOfMailNote"],
    "commentReach.js": ["delegateOf", "propsOf"],
    "darkRelay.js": ["RELAY_THREAD", "relayLine"],
    "dueWords.js": ["WORKSPACE_ZONE", "parseDue"],
    "lineNames.js": ["namesIn"],
    "obligations.js": ["ROLE_MAIL_DUE_MS", "obligationId"],
    "orgChart.js": ["positionByIdOrAlias"],
    "personNamed.js": ["personNamed", "plainName", "sameName"],
    "positionRoutines.js": ["positionHolderBot"],
    "principals.js": ["deadLetterOwnerOf", "delegateOfPrincipal", "principalOf", "texAssists"],
    "readLimit.js": ["ReadLimit"],
    "rows.js": ["IS_ABOUT"],
    "shortWords.js": ["shortWords"],
    "treeOps.js": ["underHiddenRoot"],
    "workWake.js": ["movable", "notFree", "workWakeOn"],
  });
});
