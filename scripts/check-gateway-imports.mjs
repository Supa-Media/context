#!/usr/bin/env node
/**
 * The gateway may import relative modules and its explicit collaboration boundary.
 *
 * `apps/mcp` is the piece users self-host, running on the
 * Cloudflare Workers runtime where Node built-ins do not exist. A `node:`
 * import typechecks and passes the in-memory test stub, then fails at the edge
 * on real traffic. And with `shamefully-hoist=true`, a package installed
 * anywhere in the workspace hoists to the root `node_modules`, so a bare
 * import from `apps/mcp/src` would resolve, bundle and ship without ever
 * appearing in `apps/mcp/package.json`. Requiring every specifier to be
 * relative, except for the explicit @context/collaboration boundary, catches
 * undeclared imports without forbidding the shared server merge engine.
 *
 * This began as a grep in the workflow and produced a false positive on the
 * first file that discussed imports in prose — a comment reading
 * `… from "not yours"` matched. Hence a real parser-ish pass that strips
 * comments and only looks at statement positions, and hence the self-test
 * below: a guard without one is a guard nobody has checked.
 *
 *   node scripts/check-gateway-imports.mjs [dir]   # default: the gateway's folders (gatewayFolders.mjs)
 *   node scripts/check-gateway-imports.mjs --self-test
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { gatewayFolders } from "./gatewayFolders.mjs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Remove comments without mangling string literals.
 *
 * Walks the source once tracking whether we are inside a string, a template,
 * a line comment or a block comment. Naive regex stripping breaks on the very
 * thing this file exists to check — `"https://…"` contains `//`.
 */
export function stripComments(source) {
  let out = "";
  let i = 0;
  let state = "code";
  let quote = "";

  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];

    if (state === "code") {
      if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
      if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
      if (c === '"' || c === "'" || c === "`") { state = "string"; quote = c; out += c; i += 1; continue; }
      out += c; i += 1; continue;
    }

    if (state === "string") {
      if (c === "\\") { out += c + (next ?? ""); i += 2; continue; }
      if (c === quote) { state = "code"; quote = ""; }
      out += c; i += 1; continue;
    }

    if (state === "line") {
      if (c === "\n") { state = "code"; out += c; }
      i += 1; continue;
    }

    // block
    if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
    if (c === "\n") out += c; // keep line numbers honest
    i += 1;
  }

  return out;
}

/** Every module specifier that appears in a real statement position. */
export function findSpecifiers(source) {
  const code = stripComments(source);
  const found = [];
  const patterns = [
    // import x from "y" / export { x } from "y" / import "y"
    //
    // The clause may span lines — a multi-line `import {\n  a,\n  b,\n} from`
    // is ordinary formatting, and an earlier version of this pattern excluded
    // \n and so missed every one of them. Bounded and non-greedy so it cannot
    // run away across unrelated statements; `;` still terminates.
    // `\bfrom` so a word merely ending in "from" (`"x_from"`) is not the keyword.
    /^[ \t]*(?:import|export)\b[^;]{0,400}?\bfrom[ \t\n]*["']([^"']+)["']/gm,
    /^[ \t]*import[ \t]*["']([^"']+)["']/gm,
    // dynamic import and require, anywhere
    /\bimport[ \t]*\([ \t]*["']([^"']+)["']/g,
    /\brequire[ \t]*\([ \t]*["']([^"']+)["']/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(code)) !== null) {
      const before = code.slice(0, match.index);
      found.push({ specifier: match[1], line: before.split("\n").length });
    }
  }
  return found;
}

const isRelative = (specifier) => specifier.startsWith("./") || specifier.startsWith("../");

/**
 * `--allow-node-builtins` widens the rule from "relative only" to "relative or
 * a `node:` built-in", for the one thing in this repo that is a Node program
 * rather than a Worker: `plugins/context`, which people run on their own laptop.
 *
 * The invariant that matters is the same in both places and is **not** "no
 * `node:`" — it is **no third party**. A package hoisted to the workspace root
 * resolves without ever appearing in the package's own manifest, so a
 * dependency can arrive in something published to npm without anybody adding
 * one. Keeping `node:` forbidden by default is what protects the gateway, where
 * the built-ins genuinely do not exist at runtime; the flag says "this one runs
 * on Node" out loud rather than dropping the check.
 */
const isNodeBuiltin = (specifier) => specifier.startsWith("node:");

/**
 * Packages the gateway may not reach **even by a relative path**.
 *
 * The rule above is "relative only", and inside this monorepo a relative path
 * leaves the package: `apps/mcp/src/meetings/state.js` legitimately imports
 * `../../../../packages/meetings/src/protocol.js`, because that file is the
 * meetings contract three clients and this gateway agree on. So "relative"
 * cannot be the whole rule — it says nothing about *which* sibling package.
 *
 * `packages/desktop-bridge` is the first one that has to be named.
 * `docs/decisions/desktop.md`: the bridge is a UI↔shell IPC contract, and
 * putting an Electron-shaped interface in the dependency graph of a
 * dependency-free Workers bundle that writes somebody's meeting into their own
 * bucket is a coupling nothing would ever need and a path filter cannot see.
 * The decision document asks for exactly this check —
 * *"apps/mcp/** imports nothing from packages/desktop-bridge"* — as a check
 * with a sabotage record rather than a sentence.
 *
 * Matched on the path segment, so `packages/desktop-bridge-something-else`
 * would not trip it and a deep import into `.../src/contract.ts` would.
 *
 * Sabotage record: deleting the `isForbiddenPackage` line from `offenceOf`
 * turns **3** self-test cases red — the relative ones. The by-package-name case
 * stays green without it, because the older "relative only" rule already
 * catches that spelling; the three relative cases are the ones that only this
 * rule can catch, and they are why they are written that way. Adding the import
 * to `apps/mcp/src/index.js` for real fails the checker with the message above.
 */
const FORBIDDEN_PACKAGES = ["desktop-bridge"];

export function isForbiddenPackage(specifier) {
  return FORBIDDEN_PACKAGES.some(
    (name) =>
      new RegExp(`(^|/)packages/${name}(/|$)`).test(specifier) ||
      // The workspace name, for a tree that resolves by package rather than by
      // path. `@context/desktop-bridge` and `@context/desktop-bridge/fake`.
      new RegExp(`(^|/)@context/${name}(/|$)`).test(specifier)
  );
}

/**
 * One predicate, used by the checker and by the self-test.
 *
 * They were two copies of the same condition, which is the shape of a self-test
 * that passes while the checker does something else.
 */
export function offenceOf(specifier, allowNode, file = "", allowances = []) {
  if (isForbiddenPackage(specifier)) return "forbidden";
  if (isRelative(specifier)) return null;
  // `--allow-import=<package>:<file>`: one named package, in one named file, and
  // nowhere else. The CLI's installer is the only user; see its header.
  if (allowances.some((allow) => allow.specifier === specifier && file.endsWith(allow.file))) return null;
  // The grep engine's compiled module (`apps/mcp/package.json` `imports`): the `.wasm` file in a Worker, read by
  // `apps/mcp/node/grepWasm.js` under Node. Declared in the gateway's own manifest, so nothing hoisted resolves here.
  if (specifier === "#grep-wasm" && file.endsWith("search/grepEngine.js")) return null;
  // One reviewed boundary for the bucket-backed Yjs engine; no arbitrary npm imports.
  if (!allowNode && specifier === "@context/collaboration") return null;
  if (allowNode && isNodeBuiltin(specifier)) return null;
  return "not-relative";
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (/\.(js|mjs|ts)$/.test(entry)) files.push(full);
  }
  return files;
}

function selfTest() {
  const cases = [
    ['import { readDocument } from "@context/collaboration";', true, "explicit collaboration boundary"],
    ['import { x } from "@context/collaboration/unchecked";', false, "no unchecked collaboration subpaths"],
    ['import * as Y from "yjs";', false, "Yjs only inside the collaboration package"],
    ['import grepModule from "#grep-wasm";', true, "the grep engine's module, in its one file", false, "apps/mcp/src/search/grepEngine.js"],
    ['import grepModule from "#grep-wasm";', false, "the grep engine's module nowhere else", false, "apps/mcp/src/tools/grepNotes.js"],
    // The flag widens the rule to node: built-ins and nothing else. Asserted
    // here so "allow Node" cannot quietly become "allow anything".
    ['import fs from "node:fs";', true, "node builtin under --allow-node-builtins", true],
    ['import { z } from "zod";', false, "third party under --allow-node-builtins", true],
    ['import crypto from "crypto";', false, "legacy specifier under --allow-node-builtins", true],
    ['import fs from "node:fs";', false, "named node import"],
    ['import fs\n  from "node:fs";', false, "multi-line import"],
    ['import "node:crypto";', false, "bare side-effect import"],
    ['const m = await import("node:fs");', false, "dynamic import"],
    ['import crypto from "crypto";', false, "legacy specifier"],
    ['const z = require("zod");', false, "require"],
    ['import { z } from "zod";', false, "third-party package"],
    ['export { thing } from "some-pkg";', false, "re-export"],
    ['import { R2Store } from "./store/r2.js";', true, "relative import"],
    ['import { x } from "../lib/y.js";', true, "parent-relative"],
    ['export { a } from "./a.js";', true, "relative re-export"],
    // the false positive that prompted this file
    ['// returns the same answer as "not yours"\n// distinct from "that one"', true, "prose in a line comment"],
    ['/*\n * from "not yours" — byte-identical\n */', true, "prose in a block comment"],
    ['const url = "https://example.com/a//b";', true, "url containing slashes"],
    ['const msg = "import x from \\"zod\\"";', true, "import-shaped string literal"],
    ['export const K = Object.freeze({\n  a: "x_from",\n  b: "y",\n});', true, "an exported string ending in from"],
    // The desktop bridge, which is relative and still forbidden. Every one of
    // these would have passed the "relative only" rule.
    [
      'import { getDesktopBridge } from "../../../../packages/desktop-bridge/src/index.ts";',
      false,
      "the desktop bridge by relative path",
    ],
    [
      'import type { DesktopBridge } from "../../../packages/desktop-bridge/src/contract.ts";',
      false,
      "a type-only import of the desktop bridge",
    ],
    [
      'const b = await import("./packages/desktop-bridge/src/fake.ts");',
      false,
      "a dynamic import of the desktop bridge",
    ],
    ['import { x } from "@context/desktop-bridge";', false, "the desktop bridge by package name"],
    [
      'import { x } from "../../../../packages/meetings/src/protocol.js";',
      true,
      "the meetings contract, which the gateway genuinely implements",
    ],
    [
      '// docs/decisions/desktop.md: apps/mcp must not import packages/desktop-bridge',
      true,
      "prose naming the forbidden package",
    ],
  ];

  // `--allow-import` lets one package into one file. Asserted in both
  // directions so it cannot become "allow this package anywhere".
  const allowances = [{ specifier: "add-mcp", file: "src/installer.js" }];
  cases.push(
    ['const m = await import("add-mcp");', true, "an allowed package in its named file", true, "plugins/context/src/installer.js"],
    ['const m = await import("add-mcp");', false, "the same package in any other file", true, "plugins/context/src/commands.js"],
    ['import { z } from "zod";', false, "another package in the named file", true, "plugins/context/src/installer.js"]
  );

  let failed = 0;
  for (const [source, shouldPass, label, allowNode = false, file = ""] of cases) {
    const offenders = findSpecifiers(source).filter(
      (f) => offenceOf(f.specifier, allowNode, file, allowances) !== null
    );
    const passed = offenders.length === 0;
    if (passed !== shouldPass) {
      failed += 1;
      console.error(`  FAIL  ${label} — expected ${shouldPass ? "clean" : "caught"}, got ${passed ? "clean" : "caught"}`);
    } else {
      console.log(`  ok    ${label}`);
    }
  }
  if (failed > 0) {
    console.error(`\n${failed} self-test case(s) failed — the guard is not doing what it claims.`);
    process.exit(1);
  }
  console.log("\nSelf-test passed.");
}

/*
  Run only when invoked directly.

  `stripComments` is imported by `check-exit-is-ungated.mjs`, which needs the
  same walker and must not get a second copy of it — a second implementation of
  a parser is a second place for it to be wrong. Without this guard that import
  would also *run* this check, so one guard's output would appear inside
  another's and a failure here would exit a process that was checking something
  else. Behaviour when run directly is unchanged.
*/
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const allowNode = args.includes("--allow-node-builtins");
  const allowances = args
    .filter((value) => value.startsWith("--allow-import="))
    .map((value) => {
      const [specifier, file] = value.slice("--allow-import=".length).split(":");
      return { specifier, file };
    });
  const targets = args.filter((value) => !value.startsWith("--"));
  if (args.includes("--self-test")) {
    selfTest();
  } else {
    const dirs = targets.length ? targets : gatewayFolders();
    for (const dir of dirs) checkDirectory(dir, allowNode, allowances);
  }
}

function checkDirectory(dir, allowNode, allowances = []) {
  let statInfo;
  try {
    statInfo = statSync(dir);
  } catch {
    console.error(`${dir} not found — has the layout moved?`);
    process.exit(1);
  }
  if (!statInfo.isDirectory()) {
    console.error(`${dir} is not a directory.`);
    process.exit(1);
  }

  const offenders = [];
  const forbidden = [];
  for (const file of walk(dir)) {
    const source = readFileSync(file, "utf8");
    for (const { specifier, line } of findSpecifiers(source)) {
      const offence = offenceOf(specifier, allowNode, file, allowances);
      if (offence === null) continue;
      (offence === "forbidden" ? forbidden : offenders).push(`${file}:${line}  ${specifier}`);
    }
  }

  if (forbidden.length > 0) {
    console.error(forbidden.join("\n"));
    console.error("");
    console.error(`${dir} may not import ${FORBIDDEN_PACKAGES.join(", ")}, by any path.`);
    console.error("");
    console.error("`packages/desktop-bridge` is the contract between the Expo UI and the");
    console.error("Electron shell that hosts it. The gateway is a Workers");
    console.error("bundle; a desktop IPC surface in its graph is coupling nothing needs.");
    console.error("See docs/decisions/desktop.md, 'The bridge is a package'.");
    process.exit(1);
  }

  if (offenders.length > 0) {
    console.error(offenders.join("\n"));
    console.error("");
    console.error(
      allowNode
        ? `${dir} may only import relative paths and node: built-ins.`
        : `${dir} may only import relative paths and @context/collaboration.`
    );
    console.error("");
    if (!allowNode) {
      console.error("It runs on the Cloudflare Workers runtime, where Node built-ins do not");
      console.error("exist — a 'node:' import typechecks and passes the in-memory test stub,");
      console.error("then fails at the edge on real traffic.");
    }
    console.error("And a third-party package hoisted to the workspace root would resolve");
    console.error("here without ever appearing in that package's own manifest.");
    process.exit(1);
  }
  console.log(
    allowNode
      ? `OK — every specifier in ${dir} is relative or a node: built-in.`
      : `OK — every specifier in ${dir} is relative or the collaboration boundary.`
  );
}
