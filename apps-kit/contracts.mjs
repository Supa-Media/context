/**
 * Checks that an app's host contracts are in its own words:  node apps-kit/contracts.mjs <app> <group> [<group> ...]
 * It reads the files. The typecheck beside it in every proof is what shows that the console's side fits.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const [app, ...groups] = process.argv.slice(2);
const wrong = [];
const say = (file, what) => wrong.push(`${file}: ${what}`);
const words = (source) => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
const screens = readdirSync(`packages/${app}/screens`, { recursive: true }).filter((name) => /\.tsx?$/.test(name)).map((name) => join(`packages/${app}/screens`, name));

/** Every name the app's screens import from a group. `import * as` is refused: nobody can see what it uses. */
function used(group) {
  const names = new Set();
  for (const file of screens) {
    const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    for (const node of tree.statements) {
      const from = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier?.text;
      if (from !== `@context/${app}/host/${group}`) continue;
      const list = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      if (!list || !("elements" in list)) say(file, `names nothing it takes from host/${group}`);
      else for (const each of list.elements) names.add((each.propertyName ?? each.name).text);
    }
  }
  return names;
}

for (const group of groups) {
  const file = `packages/${app}/host/${group}.d.ts`;
  const supply = [".ts", ".tsx"].map((end) => `apps/mobile/features/console/appHosts/${app}/${group}${end}`).find((path) => existsSync(path));
  const names = used(group);
  if (!existsSync(file)) { if (names.size || supply) say(file, "is gone, but something still uses it"); continue; }
  const source = readFileSync(file, "utf8"), code = words(source);
  for (const [, from] of code.matchAll(/(?:from|import\()\s*"([^"]+)"/g))
    if (!/^(react|react-native|@context\/(sdk|shared)(\/.*)?|\.\/[\w-]+)$/.test(from)) say(file, `imports ${from}. A contract may name React, React Native, the SDK, shared helpers and the contracts beside it`);
  if (/\bany\b/.test(code)) say(file, "says `any`");
  if (/export \*/.test(code)) say(file, "passes a whole file on. Write the names");
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const declared = new Set(tree.statements.flatMap((node) => {
    if (ts.isExportDeclaration(node)) return node.exportClause?.elements?.map((each) => each.name.text) ?? [];
    if (!node.modifiers?.some((each) => each.kind === ts.SyntaxKind.ExportKeyword)) return [];
    return ts.isVariableStatement(node) ? node.declarationList.declarations.map((each) => each.name.text) : [node.name?.text];
  }));
  for (const name of names) if (!declared.has(name)) say(file, `doesn't declare ${name}, which the screens use`);
  const others = groups.concat(readdirSync(`packages/${app}/host`).filter((name) => name.endsWith(".d.ts")).map((name) => name.slice(0, -5))).filter((name) => name !== group);
  const elsewhere = [...new Set(others)].filter((name) => existsSync(`packages/${app}/host/${name}.d.ts`)).map((name) => words(readFileSync(`packages/${app}/host/${name}.d.ts`, "utf8"))).join("\n");
  for (const name of declared) if (!names.has(name) && !new RegExp(`\\b${name}\\b`).test(elsewhere) && (code.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length < 2) say(file, `declares ${name}, which nothing uses`);
  if (!supply) say(file, "has nobody who supplies it");
  else if (!new RegExp(`Fits<typeof import\\("\\./${group}"\\), typeof import\\("@context/${app}/host/${group}"\\)>`).test(readFileSync(supply, "utf8"))) say(supply, "is missing the `Fits` line. Copy it from appHosts/organization/data.ts");
}

// No typecheck may be passed by turning it off.
const start = process.env.START;
if (start) {
  const diff = execFileSync("git", ["diff", "-U0", start, "--", "packages", "apps", ":!*.test.ts", ":!*.test.tsx"], { encoding: "utf8", maxBuffer: 1 << 28 });
  let at = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) at = line.slice(6);
    else if (line.startsWith("+") && /@ts-(ignore|expect-error|nocheck)|\bas any\b|\bas unknown as\b|:\s*any\b|eslint-disable/.test(line)) say(at, `gets past the typecheck: ${line.slice(1).trim().slice(0, 120)}`);
  }
}
if (wrong.length) { console.error(wrong.slice(0, 60).join("\n")); process.exit(1); }
console.log(`${app}: ${groups.join(", ")} are in the app's own words.`);
