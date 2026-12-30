// Context has to build with an optional app taken out (SUPA-542). Run by
// SDK_CHECK on every pull request. Projects is still wired into shared code,
// so the files that need it are listed in sdk-app-removal.json, and that list
// only shrinks. When the gateway's part is empty the same test requires a
// clean gateway build without the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = "scripts/sdk-app-removal.json";
const APPS = ["projects"];
const CODE = /\.[cm]?[jt]sx?$/;

/** Whether `specifier`, written in `file`, names something in the package of `app`. */
export function namesApp(file, specifier, app) {
  const path = specifier.startsWith(".") ? posix.normalize(posix.join(posix.dirname(file), specifier)) : specifier;
  return [`packages/${app}`, `@context/${app}`].some(root => path === root || path.startsWith(root + "/"));
}

export function needsApp(file, source, app) {
  if (!source.includes(app)) return false;
  if (file.endsWith("package.json")) {
    const manifest = JSON.parse(source);
    return ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
      .some(kind => Object.keys(manifest[kind] ?? {}).some(name => namesApp(file, name, app)));
  }
  const names = ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName);
  // TypeScript's scan leaves these two calls out.
  for (const [, name] of source.matchAll(/\b(?:jest\.\w+|require\.resolve)\(\s*["'`]([^"'`]+)/g)) names.push(name);
  return names.some(name => namesApp(file, name, app));
}

function filesNeeding(app) {
  // Untracked files count too, so a new one fails before it is committed.
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0");
  const deleted = new Set(execFileSync("git", ["ls-files", "-z", "--deleted"], { cwd: ROOT, encoding: "utf8" }).split("\0"));
  return files.filter(file => (CODE.test(file) || file.endsWith("package.json")) && !file.startsWith(`packages/${app}/`) &&
    !deleted.has(file) && needsApp(file, readFileSync(join(ROOT, file), "utf8"), app)).sort();
}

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

test("the gateway builds without an optional app, except for the listed files", async () => {
  const gateway = join(ROOT, "apps/mcp");
  const fromWrangler = createRequire(createRequire(join(gateway, "package.json")).resolve("wrangler/package.json"));
  const { build } = fromWrangler("esbuild");
  for (const app of APPS) {
    const broken = new Set();
    await build({
      entryPoints: [join(gateway, "src/index.js")],
      bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
      conditions: ["workerd", "worker", "browser"],
      external: ["cloudflare:*"], loader: { ".wasm": "empty" },
      plugins: [{
        name: "missing-app",
        setup({ onResolve }) {
          onResolve({ filter: new RegExp(app) }, ({ path, importer }) => {
            const file = relative(ROOT, importer).split("\\").join("/");
            if (!namesApp(file, path, app)) return undefined;
            broken.add(file);
            return { external: true };
          });
        },
      }],
    });
    assert.deepEqual([...broken].sort(), baseline[app].filter(file => file.startsWith("apps/mcp/src/")),
      `the gateway's build without packages/${app}`);
  }
});

test("each way of needing an app is found", () => {
  const file = "apps/mobile/features/a.ts";
  for (const code of [
    'import { x } from "@context/projects";', 'export * from "@context/projects/manifest";',
    'const x = require("../../../packages/projects/save.js");', 'await import("../../../packages/projects/save.js");',
    'type A = import("@context/projects").ProjectDiagnosis;',
    // Built from parts, so this file isn't found by its own search.
    ...["jest.mock", "jest.requireActual", "require.resolve"].map(call => call + '("@context/projects/manifest")'),
  ]) assert.ok(needsApp(file, code, "projects"), code);
  for (const code of ['import { x } from "./projects/lifecycle";', '// from "@context/projects"', 'import x from "@context/projects-other";']) {
    assert.ok(!needsApp(file, code, "projects"), code);
  }
  assert.ok(needsApp("apps/a/package.json", '{"dependencies":{"@context/projects":"workspace:*"}}', "projects"));
  assert.ok(!needsApp("apps/a/package.json", '{"name":"projects"}', "projects"));
});
