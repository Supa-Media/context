// Included by SDK_CHECK on every pull request. Binding modules are the only
// server composition roots. The SDK has no exception:
// it must also load with every app missing (sdkAppRemoval.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import ts from "typescript";
import { bundledApps } from "../apps/mcp/src/apps/catalog.js";

const apps = new Set(bundledApps.map(({ manifest }) => manifest.id));
const names = new Set(bundledApps.flatMap(({ manifest }) =>
  [manifest.id, ...manifest.actions.flatMap(a => a.mcp ? [a.mcp.tool] : [])]));
const gateway = "apps/mcp/src/";
// The same word for something of Context's own: an icon, and an argument of its `write` tool.
const NOT_THE_APP = { "packages/sdk/screens/index.d.ts": "mail", [gateway + "apps/savedNote.js"]: "mail" };
const core = [
  "workspaceStore/sdkBudget.js", "workspaceStore/budgetPressure.js", "workspaceStore/atomicCounters.js",
  "workspaceStore/workspaceIndex.js", "workspaceStore/noteMatches.js", "live/workspaceIndexRoute.js",
];
function* files(root) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (item.name === "node_modules") continue;
    const file = root + "/" + item.name;
    if (item.isDirectory()) yield* files(file);
    else if (/\.[cm]?[jt]sx?$/.test(file)) yield file;
  }
}

function check(file, source, app = false) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function visit(node) {
    if (ts.isStringLiteralLike(node)) {
      const text = node.text;
      const path = text.startsWith(".") ? relative(".", resolve(file, "..", text)) : text;
      if (!app) {
        assert.ok(!names.has(text) || NOT_THE_APP[file] === text, file + " names a bundled app or tool: " + text);
        for (const id of apps) {
          for (const root of ["packages/", "@context/", gateway]) {
            const target = root + id;
            assert.ok(path !== target && !path.startsWith(target + "/"), file + " depends on " + text);
          }
        }
      }
      if (file.startsWith("packages/")) {
        assert.doesNotMatch(path, /^(apps\/|@context\/convex\b|convex\/|node:sqlite)/, file + " depends on " + text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

test("bundled app code stays behind host bindings and uses platform APIs", () => {
  const sdk = [...files("packages/sdk")];
  const host = [...files(gateway + "apps")].filter(file => !file.startsWith(gateway + "apps/bindings/"));
  for (const file of [...sdk, ...host, ...core.map(f => gateway + f)]) check(file, readFileSync(file, "utf8"));
  for (const app of apps) {
    for (const file of files("packages/" + app)) check(file, readFileSync(file, "utf8"), true);
  }
});

test("direct, lazy, re-exported and hardcoded app bindings are rejected", () => {
  for (const code of [
    'import { x } from "../projects/save.js"', 'export * from "@context/projects"',
    'require("@context/projects/manifest")', 'import("../projects/manifest.js")',
    'if (tool === "project_ids") run()', 'const app = "projects"',
  ]) assert.throws(() => check("packages/sdk/runtime.js", code), /depends on|names a bundled/);
  assert.throws(() => check("packages/projects/note.js", 'import { api } from "@context/convex"', true), /depends on/);
});
