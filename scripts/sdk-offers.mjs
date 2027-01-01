/**
 * The list of what apps offer each other, `packages/sdk/offered.json`, and the checks that keep it a promise
 * (docs/decisions/app-and-console/app-screens.md).
 *
 *   node scripts/sdk-offers.mjs --write     after changing an app's `offers`
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { bundledApps } from "../apps/mcp/src/apps/catalog.js";
import { currentName, offeredBy } from "../packages/sdk/offers.js";

export const LIST = "packages/sdk/offered.json";
export const APPS = bundledApps.map(({ manifest }) => manifest);
export const listText = (apps = APPS) => JSON.stringify(offeredBy(apps), null, 2) + "\n";

// The parts, and what makes a set of them for another list, which only a test needs.
const PARTS = { IfAction: ["id"], IfFolder: ["folder"], IfRows: ["folder", "index"] };
const named = text => text === "createParts" || Object.hasOwn(PARTS, text);

/** What a file shows from other apps, each as its manifest should say it, and every place that can't be told from reading it. */
export function shownIn(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const shown = new Set();
  const unclear = [];
  const at = node => `${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`;
  (function visit(node) {
    if (ts.isJsxOpeningLikeElement(node)) {
      const wanted = Object.hasOwn(PARTS, node.tagName.getText(tree)) ? PARTS[node.tagName.getText(tree)] : null;
      if (wanted) {
        // A spread after the name could replace it.
        const spread = node.attributes.properties.some(ts.isJsxSpreadAttribute);
        const given = node.attributes.properties.find(p => ts.isJsxAttribute(p) && wanted.includes(p.name.getText(tree)))?.initializer;
        const value = given && ts.isJsxExpression(given) ? given.expression : given;
        if (!spread && value && ts.isStringLiteralLike(value)) shown.add(value.text);
        else unclear.push(at(node));
      }
      // `T.IfRows` says its part here and nowhere else.
      else if (ts.isPropertyAccessExpression(node.tagName)) visit(node.tagName);
    } else if (ts.isIdentifier(node) && named(node.text) &&
        !ts.isJsxClosingElement(node.parent) && !(ts.isImportSpecifier(node.parent) && !node.parent.propertyName)) {
      // Renamed, passed on or called: it would show something this can't see.
      unclear.push(at(node));
    }
    if (ts.isJsxOpeningLikeElement(node)) node.attributes.forEachChild(visit);
    else ts.forEachChild(node, visit);
  })(tree);
  return { shown: [...shown].sort(), unclear };
}

const TESTS = /(^|\/)(tests?|__tests__|node_modules)(\/|$)/;

/** Every file of a package, by its path in it. Never into `node_modules`: the packages there link back to each other without end. */
const filesIn = (folder, under = "") => readdirSync(join(folder, under), { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? (entry.name === "node_modules" ? [] : filesIn(folder, `${under}${entry.name}/`)) : [`${under}${entry.name}`]);

/** What is wrong with how one app says what it uses. `folder` is its package. */
export function usesProblems(app, folder, offered = offeredBy(APPS)) {
  const files = filesIn(folder).filter(file => /\.[jt]sx?$/.test(file) && !TESTS.test(file));
  const shown = new Set();
  const problems = [];
  for (const { id } of app.listens ?? []) {
    if (!currentName(offered, id, "signals")) problems.push(`${app.id} listens for ${id}, which no app sends`);
  }
  for (const file of files) {
    const found = shownIn(file, readFileSync(join(folder, file), "utf8"));
    for (const name of found.shown) shown.add(name);
    for (const place of found.unclear) problems.push(`${app.id}: ${place} has to name what it shows in plain text`);
  }
  const listed = (app.uses ?? []).map(use => use.id ?? use.index ?? use.folder);
  for (const name of shown) if (!listed.includes(name)) problems.push(`${app.id} shows ${name}: add it to "uses" in its manifest`);
  for (const name of listed) {
    if (!shown.has(name)) problems.push(`${app.id} no longer shows ${name}: take it out of "uses"`);
    if (!["actions", "folders", "indexes"].some(kind => Object.hasOwn(offered[kind], name))) problems.push(`${app.id} uses ${name}, which no app offers`);
  }
  if (listed.length) {
    const tests = join(folder, "tests");
    const drawn = existsSync(tests) && readdirSync(tests).some(file => /\.test\.tsx?$/.test(file) && readFileSync(join(tests, file), "utf8").includes("togetherCases("));
    if (!drawn) problems.push(`${app.id} shows other apps' things: draw its pages with togetherCases in ${tests}`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--write")) writeFileSync(LIST, listText());
  else process.stdout.write(listText());
}
