// Context has to build with an optional app taken out, and an app may import
// only the SDK and shared helpers (SUPA-542). Run by SDK_CHECK on every pull
// request. The shared files that still need an app are listed in
// sdk-app-removal.json, and that list only shrinks. When the gateway's part is
// empty the same test requires a gateway build that needs the app only where
// apps are registered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { BINDINGS, REMOVALS, bindingWithout, withoutLines } from "./without-app.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = "scripts/sdk-app-removal.json";
const APPS = ["areas", "bots", "mail", "meetings", "organization", "projects"];
/** Tests of an app inside the console's own pages. They go with that app, so they may name it and no other. */
function testsOf(app) { return `apps/mobile/__tests__/apps/${app}/`; }
// The only places that may name an app: one list for the server, one for the
// phone and web app (its screens apart, so they load with the page, and what it draws over every page), which also has to
// declare the packages it lists.
const REGISTERS = ["apps/mcp/src/apps/bindings/", "apps/mobile/features/console/plugins/bundledApps.ts",
  "apps/mobile/features/console/plugins/bundledScreens.ts", "apps/mobile/features/console/plugins/bundledEverywhere.ts", "apps/mobile/package.json",
  ...APPS.map(testsOf)];
// An app's adapter in the gateway: it goes with the app, so it may import it. What it takes from the gateway in turn is
// listed in apps/mcp/test/appFolders.test.mjs, and that list only shrinks.
const ADAPTERS = { areas: "apps/mcp/src/areas/", organization: "apps/mcp/src/organization/", projects: "apps/mcp/src/projects/" };
// An app's own folders in the console, for one whose screens are not in its package yet. They go with it too, and only its
// hand-over files (`handedOver` in without-app.mjs) import them.
const IN_CONSOLE = {
  areas: ["apps/mobile/features/console/files/folderPage/areas/", "apps/mobile/features/e2e/areas/"],
  organization: ["apps/mobile/features/console/appHosts/organization/", "apps/mobile/features/e2e/organization/"],
};
const goesWith = (file, app) => [`packages/${app}/`, ADAPTERS[app], ...(IN_CONSOLE[app] ?? [])].some(folder => folder && file.startsWith(folder));
// What an app may import besides its own files.
const FOR_APPS = ["sdk", "shared"];
// Files of an app that still import something else. Only shrinks.
const STILL_REACH = {
  areas: [],
  bots: [],
  mail: [],
  meetings: ["packages/meetings/package.json", "packages/meetings/test/chunks.test.mjs",
    "packages/meetings/test/recorder.test.mjs", "packages/meetings/test/test.mjs"],
  organization: [],
  projects: [],
};
const CODE = /\.[cm]?[jt]sx?$/;

/** Where `specifier`, written in `file`, points in this repository; null for a package from outside it. */
export function target(file, specifier) {
  if (specifier.startsWith(".")) return posix.normalize(posix.join(posix.dirname(file), specifier));
  // The phone and web app's own alias, which its bundler also follows from a package.
  if (specifier.startsWith("@/")) return posix.normalize("apps/mobile/" + specifier.slice(2));
  const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
  if (folders.has(name)) return folders.get(name) + specifier.slice(name.length);
  return specifier.startsWith("@context/") ? specifier.replace("@context/", "packages/") : null;
}

const inside = (path, root) => path === root || path.startsWith(root + "/");

/** Every name `source` imports: statements, types, `import()`, `require`, and the test runners' own calls. */
function importedNames(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const names = [];
  const add = node => { if (node && ts.isStringLiteralLike(node)) names.push(node.text); };
  (function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) add(node.expression);
    else if (ts.isImportTypeNode(node)) add(node.argument.literal);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      /^(require|require\.\w+|jest\.\w+|vi\.\w+)$/.test(node.expression.getText(tree)))) add(node.arguments[0]);
    ts.forEachChild(node, visit);
  })(tree);
  return names;
}

/** Everything in this repository that `file` imports or, for a package.json, depends on. */
export function targets(file, source) {
  let names;
  if (file.endsWith("package.json")) {
    const manifest = JSON.parse(source);
    names = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
      .flatMap(kind => Object.keys(manifest[kind] ?? {}));
  } else {
    names = importedNames(file, source);
  }
  return names.map(name => target(file, name)).filter(Boolean);
}

export const needsApp = (file, source, app) =>
  source.includes(app) && targets(file, source).some(path => inside(path, `packages/${app}`));

/** What a file of `app` imports that an app may not. */
export const reaches = (file, source, app) =>
  targets(file, source).filter(path => ![app, ...FOR_APPS].some(name => inside(path, `packages/${name}`)));

const placesOf = app => REGISTERS.filter(place => !APPS.some(other => other !== app && place === testsOf(other)));
const registers = (file, app) => placesOf(app).some(place => place.endsWith("/") ? file.startsWith(place) : file === place);

const list = (...args) => execFileSync("git", ["ls-files", "-z", ...args],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0");
// Untracked files count too, so a new one fails before it is committed.
const deleted = new Set(list("--deleted"));
const sources = new Map(list("--cached", "--others", "--exclude-standard", "--deduplicate")
  .filter(file => (CODE.test(file) || file.endsWith("package.json")) && !deleted.has(file))
  .map(file => [file, readFileSync(join(ROOT, file), "utf8")]));

// Each package's own name, so one outside the @context scope is still found.
const folders = new Map([...sources].filter(([file]) => /^packages\/.*package\.json$/.test(file))
  .map(([file, source]) => [JSON.parse(source).name, posix.dirname(file)]).filter(([name]) => name));

// Only a door replaced during removal may import the package from shared console code.
const screenDoor = (file, app) => file.startsWith(`apps/mobile/features/console/appDoors/${app}/`);
const replacedDoor = (file, app) => screenDoor(file, app) && Object.hasOwn(REMOVALS[app]?.handedOver ?? {}, file);
const filesNeeding = app => [...sources].filter(([file, source]) =>
  !goesWith(file, app) && !registers(file, app) && !replacedDoor(file, app) && needsApp(file, source, app)).map(([file]) => file).sort();

const baseline = JSON.parse(readFileSync(join(ROOT, BASELINE), "utf8"));

test("the shared files that need an optional app only get fewer", () => {
  assert.deepEqual(Object.keys(baseline), APPS);
  for (const app of APPS) {
    const now = filesNeeding(app);
    const added = now.filter(file => !baseline[app].includes(file));
    const gone = baseline[app].filter(file => !now.includes(file));
    assert.deepEqual(added, [], `these files newly need packages/${app}, so Context would not build without it`);
    assert.deepEqual(gone, [], `these files no longer need packages/${app}: take them out of ${BASELINE}`);
  }
});

test("an app imports only the SDK and shared helpers, never another app", () => {
  assert.deepEqual(Object.keys(STILL_REACH), APPS);
  for (const app of APPS) {
    const own = [...sources].filter(([file]) => file.startsWith(`packages/${app}/`));
    assert.ok(own.length > 5, `packages/${app} was read`);
    const now = own.filter(([file, source]) => reaches(file, source, app).length).map(([file]) => file).sort();
    assert.deepEqual(now, STILL_REACH[app], `packages/${app} may import only its own files and ${FOR_APPS.join(", ")}`);
  }
});

test("taking an app out of the checkout takes out all that names it in the console", () => {
  for (const [app, { package: name, folders: gone, registers: plain }] of Object.entries(REMOVALS)) {
    assert.equal(folders.get(name), `packages/${app}`);
    // A list that says nothing of this app stays as it is.
    const consoles = placesOf(app).filter(place => place.startsWith("apps/mobile/") && (!sources.has(place) || needsApp(place, sources.get(place), app))).sort();
    if (app === "areas") {
      const shared = testsOf("organization") + "orgAppAreasRoot.test.ts";
      assert.ok(targets(shared, sources.get(shared)).includes(testsOf("areas") + "mockChartMetrics"));
      consoles.push(shared);
    }
    const taken = [...gone.filter(folder => !goesWith(folder + "/", app)).map(folder => CODE.test(folder) ? folder : folder + "/"), ...Object.keys(plain), "apps/mobile/package.json"];
    assert.deepEqual(taken.sort(), consoles.sort());
    for (const [file, specifier] of Object.entries(plain)) {
      const stand = target(file, specifier) + ".ts";
      assert.ok(sources.has(stand), stand);
      assert.ok(!needsApp(stand, sources.get(stand), app), stand);
      const left = withoutLines(sources.get(file), name, specifier);
      assert.ok(!needsApp(file, left, app), file);
      for (const other of APPS.filter(each => each !== app)) {
        assert.equal(needsApp(file, left, other), needsApp(file, sources.get(file), other), `${file} still has ${other}`);
      }
    }
  }
});

test("only its hand-over files reach an app's own folders in the console, and each has a plain version", () => {
  for (const [app, own] of Object.entries(IN_CONSOLE)) {
    const { folders: gone, handedOver } = REMOVALS[app];
    for (const folder of own) assert.ok(gone.includes(folder.slice(0, -1)), folder);
    const reaching = [...sources].filter(([file, source]) => !gone.some(folder => inside(file, folder)) && CODE.test(file) &&
      targets(file, source).some(path => own.some(folder => inside(path, folder.slice(0, -1))) ||
        (screenDoor(file, app) && inside(path, `packages/${app}`)))).map(([file]) => file);
    assert.deepEqual(reaching.sort(), Object.keys(handedOver).sort(), `ask the ${app} app through its hand-over files`);
    for (const [file, plain] of Object.entries(handedOver)) {
      const stand = [".ts", ".tsx"].map(end => target(file, plain) + end).find(path => sources.has(path));
      assert.ok(stand, `${plain} beside ${file}`);
      assert.ok(!reaching.includes(stand), stand);
      if (app === "organization" && screenDoor(file, app)) assert.equal(plain, "../noOrganization", file);
      assert.ok(!needsApp(stand, sources.get(stand), app), stand);
    }
  }
});

test("a gateway with no apps has a plain version of every registration", () => {
  const exported = source => [...source.matchAll(/^export const (\w+)/gm)].map(([, name]) => name);
  const plain = exported(sources.get("apps/mcp/src/apps/noApps.js"));
  const needed = [...sources].filter(([file]) => file.startsWith(BINDINGS + "/")).flatMap(([, source]) => exported(source));
  assert.ok(needed.includes("bundledApps") && needed.length >= 12);
  assert.deepEqual(plain.toSorted(), needed.toSorted());
  for (const [app, { folders: gone }] of Object.entries(REMOVALS)) {
    if (ADAPTERS[app]) assert.ok(gone.includes(ADAPTERS[app].slice(0, -1)), app);
  }
});

test("every package with an app manifest is checked", () => {
  const found = readdirSync(join(ROOT, "packages")).filter(name => existsSync(join(ROOT, "packages", name, "manifest.js")));
  assert.ok(found.includes("projects"));
  assert.deepEqual(found.filter(name => !APPS.includes(name)), []);
});

test("the SDK loads with every optional app missing", () => {
  const modules = readdirSync(join(ROOT, "packages/sdk")).filter(name => name.endsWith(".js"));
  assert.ok(modules.includes("data.js") && modules.includes("operations.js"));
  // index.js also loads the recording SDK, which is TypeScript the app compiles.
  const load = modules.filter(name => name !== "index.js");
  const run = extra => spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { register } from "node:module";
    const missing = ${JSON.stringify(APPS)}.flatMap(app => ["/packages/" + app + "/", "@context/" + app]);
    register("data:text/javascript," + encodeURIComponent(
      "const missing = " + JSON.stringify(missing) + ";" +
      "export async function resolve(name, context, next) {" +
      " const found = await next(name, context);" +
      " if (missing.some(part => found.url.includes(part) || name.startsWith(part))) throw new Error('missing app: ' + name);" +
      " return found; }"));
    for (const name of ${JSON.stringify(load)}) await import(${JSON.stringify(new URL("../packages/sdk/", import.meta.url).href)} + name);
    ${extra}
  `], { cwd: ROOT, encoding: "utf8" });
  const clean = run("");
  assert.equal(clean.status, 0, clean.stderr);
  // The app really is missing in that process.
  const broken = run(`await import(${JSON.stringify(new URL("../packages/projects/manifest.js", import.meta.url).href)});`);
  assert.notEqual(broken.status, 0);
  assert.match(broken.stderr, /missing app/);
});

/** Whether `file` registers `app` in the gateway, so taking it out changes the file. */
const registration = (file, app) => file?.startsWith(BINDINGS + "/") === true && bindingWithout(sources.get(file), app) !== sources.get(file);

test("taking one app out of the gateway leaves the others registered", () => {
  const files = [...sources.keys()].filter(file => file.startsWith(BINDINGS + "/"));
  const of = app => files.filter(file => registration(file, app)).map(file => file.slice(BINDINGS.length + 1, -3));
  assert.deepEqual(of("areas"), ["actions", "catalog", "notes", "parts", "routines"]);
  assert.ok(of("projects").length >= 12 && !of("projects").includes("parts"));
  assert.deepEqual(of("organization"), ["actions", "catalog", "chart", "notes", "parts", "routines"]);
  assert.deepEqual(files.filter(file => !Object.keys(ADAPTERS).some(app => registration(file, app))), [], "each registers an app this knows");
  // Without one of them, what the others registered in the same file is still there.
  const left = (app, file) => bindingWithout(sources.get(`${BINDINGS}/${file}.js`), app);
  for (const [app, kept] of [["areas", ["projectTools,", "meetingTools,"]], ["projects", ["meetingTools,", "manifest: areasApp"]], ["organization", ["projectTools,", "manifest: areasApp"]]]) {
    for (const each of kept) assert.ok(left(app, "catalog").includes(each), `${each} without ${app}`);
  }
  assert.equal(left("organization", "chart"), 'export * from "../noApps.js";\n');
  assert.match(left("organization", "parts"), /  areas,/);
  assert.match(left("organization", "routines"), /source: areaRoutineSource/);
  assert.match(left("areas", "notes"), /organization: \{ healthSections/);
  assert.match(left("organization", "notes"), /areas: \{ healthSections/);
  assert.match(left("areas", "actions"), /projects: \{[\s\S]*meetings: \{/);
  assert.doesNotMatch(left("projects", "actions"), /projects|const check/);
  assert.equal(left("projects", "save"), 'export * from "../noApps.js";\n');
});

test("the gateway builds without an optional app, except for the listed files", async () => {
  const gateway = join(ROOT, "apps/mcp");
  const fromWrangler = createRequire(createRequire(join(gateway, "package.json")).resolve("wrangler/package.json"));
  const { build } = fromWrangler("esbuild");
  for (const app of APPS) {
    const broken = new Set();
    const { metafile } = await build({
      absWorkingDir: ROOT, metafile: true,
      entryPoints: [join(gateway, "src/index.js")],
      bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
      conditions: ["workerd", "worker", "browser"],
      external: ["cloudflare:*"], loader: { ".wasm": "empty" },
      plugins: [{
        name: "missing-app",
        setup({ onResolve, onLoad }) {
          const adapter = ADAPTERS[app];
          // An app with its adapter apart is taken out whole, as scripts/without-app.mjs does it.
          if (adapter) onLoad({ filter: /apps\/bindings\/\w+\.js$/ }, ({ path }) =>
            ({ contents: bindingWithout(sources.get(relative(ROOT, path).split("\\").join("/")), app), loader: "js" }));
          onResolve({ filter: new RegExp(app) }, ({ path, importer }) => {
            const file = relative(ROOT, importer).split("\\").join("/");
            if (adapter && target(file, path)?.startsWith(adapter)) {
              broken.add(file);
              return { external: true };
            }
            if (!inside(target(file, path) ?? "", `packages/${app}`)) return undefined;
            broken.add(file);
            return { external: true };
          });
        },
      }],
    });
    const bundled = Object.keys(metafile.inputs);
    assert.ok(bundled.includes("apps/mcp/src/index.js"));
    assert.deepEqual([...broken].filter(file => !registers(file, app) && !baseline[app].includes(file)), [],
      `the gateway's build without packages/${app}`);
    assert.deepEqual(bundled.filter(file => file.startsWith(`packages/${app}/`) || (ADAPTERS[app] && file.startsWith(ADAPTERS[app]))), []);
    if (ADAPTERS[app]) {
      assert.deepEqual([...broken], [], `the gateway's build with ${app} and its adapter gone`);
      // The plain version is read only where the app was alone in a file; without Areas none is, for Organization is in `routines.js`.
      const emptied = [...sources.keys()].some(file => registration(file, app) && bindingWithout(sources.get(file), app) === 'export * from "../noApps.js";\n');
      assert.equal(bundled.includes("apps/mcp/src/apps/noApps.js"), emptied);
      continue;
    }
    // The app really was missing, for as long as the gateway needs it.
    assert.equal(broken.size > 0, bundled.some(file => needsApp(file, sources.get(file) ?? "", app)));
  }
});

test("each way of needing an app is found", () => {
  const file = "apps/mobile/features/a.ts";
  for (const code of [
    'import { x } from "@context/projects";', 'export * from "@context/projects/manifest";',
    'const x = require("../../../packages/projects/save.js");', 'await import("../../../packages/projects/save.js");',
    'type A = import("@context/projects").ProjectDiagnosis;',
    // Built from parts, so this file isn't found by its own search.
    ...["jest.mock", "vi.mock", "jest.requireActual<Record<string, unknown>>", "require.resolve"].map(call => call + '("@context/projects/manifest")'),
    'const quote = /[`"]/; await import("@context/projects/save");',
  ]) assert.ok(needsApp(file, code, "projects"), code);
  for (const code of ['import { x } from "./projects/lifecycle";', '// from "@context/projects"', 'import x from "@context/projects-other";']) {
    assert.ok(!needsApp(file, code, "projects"), code);
  }
  assert.ok(needsApp("apps/a/package.json", '{"dependencies":{"@context/projects":"workspace:*"}}', "projects"));
  assert.ok(!needsApp("apps/a/package.json", '{"name":"projects"}', "projects"));
});

test("an app's import of anything but the SDK and shared helpers is found", () => {
  const file = "packages/projects/rules/save.js";
  for (const [code, found] of [
    ['import "@context/meetings/note";', "packages/meetings/note"],
    ['import "../../meetings/src/note.js";', "packages/meetings/src/note.js"],
    ['import "../../../apps/mcp/src/workspaceStore/facts.js";', "apps/mcp/src/workspaceStore/facts.js"],
    ['import "@context/recordings";', "packages/recordings"],
    ['import "@context/sdk-other";', "packages/sdk-other"],
    ['import "@supa-media/context-encryption-decryptor";', "packages/encryption-decryptor"],
    ['import "@/features/console/nav";', "apps/mobile/features/console/nav"],
  ]) assert.deepEqual(reaches(file, code, "projects"), [found], code);
  for (const code of ['import "@context/sdk/data";', 'import "../../sdk/app.js";', 'import "../fields.js";',
    'import "../../shared/src/sheetCsv.cjs";', 'import "react";']) assert.deepEqual(reaches(file, code, "projects"), [], code);
});

test("only the registration files may name an app, and one app's tests only that app", () => {
  for (const app of APPS) {
    for (const file of placesOf(app)) assert.ok(registers(file.endsWith("/") ? file + "tools.js" : file, app), file);
    for (const file of ["apps/mcp/src/apps/run.js", "apps/mcp/src/apps/bindings.js", "apps/mobile/features/console/plugins/appViews.ts",
      "apps/desktop/package.json"]) assert.ok(!registers(file, app), file);
    for (const other of APPS) assert.equal(registers(testsOf(other) + "page.test.ts", app), other === app, `${other}'s tests name ${app}`);
  }
});
