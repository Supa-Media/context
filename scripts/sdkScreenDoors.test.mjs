// The screens of Organization, Mail and Bots are each in a package of their own. The rest of the app reaches
// them only through doors, `features/console/appDoors/<app>/*.ts`, so that one day a build can leave an app out by swapping its
// doors. Run by SDK_CHECK on every pull request. Fixtures (`features/e2e/`) and tests draw the insides, so they may
// reach in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "apps/mobile/";
const CONSOLE = `${APP}features/console/`;
const DOORS = `${CONSOLE}appDoors/`;
const HOMES = { organization: "packages/organization/screens/", mail: "packages/mail/screens/", bots: "packages/bots/screens/" };
/** What the console hands each, which its screens import as `@context/<app>/host/<name>`. */
const HOSTS = `${CONSOLE}appHosts/`;
// Old folders, gone once an app has its own.
const WAS = {
  organization: ["orgApp", "orgPage", "office", "settings/organization", "files/folderPage/organization", "organization"],
  mail: ["agentMail", "mailPage", "mail"],
  bots: ["files/folderPage/bots", "../botChat"],
};
// What the app's first screens load of each before anybody opens it, and how many of the console's files each is handed,
// `features/design` aside. Both only go down, except where a rule of Organization's moves to the console (five files in `features/approvals/chart`)
// and for the switch of an app it draws something of (`plugins/botsOn.ts`, 2027-01-02).
const LOADED_AT_START = { organization: 15, mail: 26, bots: 5 };
const TAKEN = { organization: 79, mail: 115, bots: 51 };

const files = new Map(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", `${APP}features`, `${APP}app`, ...Object.values(HOMES)], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 })
  .split("\0").filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.d\.ts$/.test(file) && existsSync(join(ROOT, file)))
  .map((file) => [file, readFileSync(join(ROOT, file), "utf8")]));

const at = (from, spec) => (spec.startsWith("@context/") ? spec.replace(/^@context\/(organization|mail|bots)\/host\//, `${HOSTS}$1/`).replace(/^@context\/(organization|mail|bots)\//, "packages/$1/") : spec.startsWith("@/") ? APP + spec.slice(2) : spec.startsWith(".") ? posix.join(posix.dirname(from), spec) : null);
const fileOf = (path) => ["", ".ts", ".tsx", ".web.ts", ".web.tsx", "/index.ts", "/index.tsx"].map((end) => path + end).find((file) => files.has(file));

const typesOnly = (clause) => clause?.isTypeOnly === true || (clause !== undefined && !clause.name && clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((each) => each.isTypeOnly));

/**
 * Each import of a file: where it points, and whether the importing file loads it there and then. A `require()` is the
 * other half of a code split (`features/app/lazyView.tsx`), so it doesn't.
 */
function importsOf(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const add = (node, now) => { const path = node && ts.isStringLiteralLike(node) ? at(file, node.text) : null; if (path) found.push({ path, now }); };
  for (const line of tree.statements) {
    if (ts.isImportDeclaration(line)) add(line.moduleSpecifier, !typesOnly(line.importClause));
    else if (ts.isExportDeclaration(line) && line.moduleSpecifier) add(line.moduleSpecifier, !line.isTypeOnly);
  }
  if (/\b(?:import|require)\(/.test(source)) {
    (function visit(node) {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], false);
      else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") add(node.arguments[0], false);
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal, false);
      ts.forEachChild(node, visit);
    })(tree);
  }
  return found;
}
const imports = new Map([...files].map(([file, source]) => [file, importsOf(file, source)]));
const inside = (home, path) => `${path}/`.startsWith(home);

const reachingIn = (app) => [...imports].filter(([file]) => !inside(HOMES[app], file) && !file.startsWith(`${DOORS}${app}/`) && !file.startsWith(`${APP}features/e2e/`))
  .flatMap(([file, all]) => all.filter(({ path }) => inside(HOMES[app], path)).map(({ path }) => `${file} takes ${path}`));

const loadedAtStart = (() => {
  const seen = new Set([...files.keys()].filter((file) => file.startsWith(`${APP}app/`) && !/fixture|e2e/i.test(file)));
  for (const file of seen) for (const { path, now } of imports.get(file) ?? []) { const next = now && fileOf(path); if (next) seen.add(next); }
  return seen;
})();

for (const app of Object.keys(HOMES)) {
  test(`${app}: its screens are in one folder`, () => {
    assert.ok([...files.keys()].some((file) => file.startsWith(HOMES[app])), `${HOMES[app]} holds nothing`);
    for (const old of WAS[app]) assert.deepEqual([...files.keys()].filter((file) => file.startsWith(posix.join(CONSOLE, old, "/"))), [], `${old} is still there`);
  });

  test(`${app}: the rest of the app comes in through its doors`, () => {
    assert.ok([...files.keys()].some((file) => file.startsWith(`${DOORS}${app}/`)), "there is a door");
    assert.deepEqual(reachingIn(app), []);
  });

  test(`${app}: a door only hands things on`, () => {
    const doors = [...files].filter(([file]) => file.startsWith(`${DOORS}${app}/`));
    assert.ok(doors.length > 0, "there is a door");
    for (const [file, source] of doors) {
      const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false);
      for (const line of tree.statements) {
        assert.ok(ts.isExportDeclaration(line) && line.moduleSpecifier && line.exportClause && ts.isNamedExports(line.exportClause), `${file} has a line that isn't \`export { name } from "..."\``);
        assert.ok(inside(HOMES[app], at(file, line.moduleSpecifier.text) ?? ""), `${file} hands on something that isn't ${app}'s`);
      }
    }
  });

  test(`${app}: nothing more of it loads before it is opened`, () => {
    const now = [...loadedAtStart].filter((file) => file.startsWith(HOMES[app])).length;
    assert.ok(now <= LOADED_AT_START[app], `${now} files load with the app's first screens, ${LOADED_AT_START[app]} at most: give what is opened later a door of its own and keep its \`import()\``);
  });

  test(`${app}: what the console hands its open pages waits for one to open`, () => {
    assert.deepEqual([...loadedAtStart].filter((file) => file.startsWith(`${HOSTS}${app}/`)), [`${HOSTS}${app}/start.ts`], "a name the first screens need goes in start.ts");
  });

  test(`${app}: it takes no more from the rest of the app than it did`, () => {
    const now = new Set([...imports].filter(([file]) => file.startsWith(`${HOSTS}${app}/`)).flatMap(([, all]) => all).map(({ path }) => path).filter((path) => !path.startsWith(`${APP}features/design`) && !path.startsWith(HOSTS))).size;
    assert.ok(now <= TAKEN[app], `${now} files, ${TAKEN[app]} at most`);
  });
}
