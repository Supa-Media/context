/**
 * The repository files a job can actually execute, followed from its entry
 * points through imports.
 *
 * Package-level scoping treats an app as one unit: touch any file in
 * `apps/convex` and every job that uses a Convex helper runs. A job whose
 * subject is a few entry points (the collaboration browser run mounts one
 * fixture screen and one test Worker) can be scoped by the files those entries
 * reach instead.
 *
 * It fails open in three ways, because a skipped job that should have run is
 * the expensive mistake:
 *
 * - a workspace package imported by name is followed from its `main` (or the
 *   subpath named) like any other file, but one with no `main` to follow
 *   claims the whole package and its workspace dependencies;
 * - inside an app an entry lives in, every top-level file but lint,
 *   test-runner and store configs (build configs like `metro.config.js`,
 *   `wrangler.toml` or `package.json` that nothing imports) stays watched. An
 *   asset nothing imports is not; one that is imported was reached. An app
 *   the walk only passes through (the editor imports the gateway's form
 *   grammar) is not built by this job, so only the files reached in it count;
 * - a specifier it cannot resolve is ignored only when it names no workspace
 *   file, which is the case for every npm dependency.
 *
 * A statement that imports only types (`import type`) is not followed: the
 * types are erased and nothing it names runs.
 *
 * What it cannot see is code loaded by computed path (`require(variable)`);
 * the app has none, and `check-ci-path-gates.mjs` pins the entry list.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { workspacePaths } from "./check-ci-path-gates.mjs";

const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SUFFIXES = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const PLATFORMS = ["web", "native", "ios", "android"];
const INDEXES = ["index.ts", "index.tsx", "index.js", "index.mjs"];
const SPECIFIERS = [
  /(?:^|\n)\s*(?:import|export)\b[^'"]{0,400}?\bfrom\s*["']([^"']+)["']/g,
  /(?:^|\n)\s*import\s*["']([^"']+)["']/g,
  /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

const TYPE_ONLY = /^\s*(?:import|export)\s+type\s/;

const isFile = (root, path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile();

function candidates(root, base) {
  const found = [];
  for (const suffix of SUFFIXES) found.push(base + suffix);
  for (const platform of PLATFORMS) for (const ext of [".ts", ".tsx", ".js", ".jsx"]) found.push(`${base}.${platform}${ext}`);
  for (const index of INDEXES) found.push(`${base}/${index}`);
  return found.filter((path) => isFile(root, path));
}

/** `apps/mobile/features/x.tsx` → `apps/mobile`, the unit the fail-open rules apply to. */
export const appOf = (file) => (file.startsWith("apps/") ? file.split("/").slice(0, 2).join("/") : null);

/** `packages/shared/src/x.ts` → `packages/shared`. */
const unitOf = (file) => (/^(apps|packages)\//.test(file) ? file.split("/").slice(0, 2).join("/") : null);

/**
 * `@context/convex` → `apps/convex`, `@context/shared` → `packages/shared`:
 * workspace members imported by name are followed file by file too, so an
 * entry that imports two files of a package is not affected by the other
 * hundred. The editor imports five files of `@context/shared`; claiming the
 * whole package ran the editor's browser tests on every website change.
 */
export function appPackages(root) {
  const byName = new Map();
  for (const parent of ["apps", "packages"]) {
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const manifest = join(root, parent, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(manifest)) {
        const { name, main } = JSON.parse(readFileSync(manifest, "utf8"));
        if (name) byName.set(name, { dir: `${parent}/${entry.name}`, main });
      }
    }
  }
  return byName;
}

function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/**
 * The files one repository file imports, and the workspace packages it claims
 * whole, one step deep. `reach` follows these edges; `precheck-tests` builds
 * its import graph from the same edges, so both read imports one way.
 *
 * `files` are repository-relative candidates that exist (a specifier that
 * resolves to nothing is dropped); `packages` are workspace package names with
 * no entry to follow, which the caller must claim whole. A file that is not
 * source (no JS or TS extension) imports nothing.
 */
export function importsOf(file, root, appsByName) {
  const files = [];
  const packages = [];
  if (!SOURCE.test(file)) return { files, packages };
  const source = readFileSync(join(root, file), "utf8");
  for (const pattern of SPECIFIERS) {
    for (const [statement, specifier] of source.matchAll(pattern)) {
      // `import type … from` and `export type … from` are erased before the
      // code runs, so what they name is not executed (an earlier two-line icon
      // list change ran the editor's browser tests through one).
      if (TYPE_ONLY.test(statement)) continue;
      if (specifier.startsWith(".")) {
        const base = relative(root, resolve(root, dirname(file), specifier)).replaceAll("\\", "/");
        if (!base.startsWith("..")) files.push(...candidates(root, base));
      } else if (specifier.startsWith("@context/") || specifier.startsWith("@supa-media/")) {
        // What the console hands an app (`apps/mobile/sdkHost.js`): the package's own file only throws.
        const handed = /^@context\/([\w-]+)\/host\/(\w+)$/.exec(specifier);
        const supplied = handed ? candidates(root, `apps/mobile/features/console/appHosts/${handed[1]}/${handed[2]}`) : [];
        if (supplied.length > 0) {
          files.push(...supplied);
          continue;
        }
        const name = packageName(specifier);
        const target = appsByName.get(name);
        if (!target) {
          packages.push(name);
          continue;
        }
        // A subpath with only a `.d.ts` resolves to nothing: types do not run.
        const sub = specifier.slice(name.length + 1);
        const base = sub ? `${target.dir}/${sub}` : target.main && !target.main.includes("/entry") ? `${target.dir}/${target.main}` : null;
        if (base) files.push(...candidates(root, base.replace(/\.(js|ts|mjs)$/, "")));
        else packages.push(name);
      }
    }
  }
  return { files, packages };
}

export function reach(entries, root = process.cwd()) {
  const appsByName = appPackages(root);
  const packages = new Set();
  const files = new Set();
  const units = new Set();
  // The apps the entries live in: the ones whose build this job runs, so the
  // only ones whose configs and assets can change what it executes.
  const apps = new Set();
  const queue = [];
  for (const entry of entries) {
    if (!isFile(root, entry)) throw new Error(`Scope entry ${entry} does not exist`);
    queue.push(entry);
    const app = appOf(entry);
    if (app) apps.add(app);
  }

  while (queue.length > 0) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    const unit = unitOf(file);
    if (unit) units.add(unit);
    const imports = importsOf(file, root, appsByName);
    queue.push(...imports.files);
    for (const name of imports.packages) packages.add(name);
  }

  const packagePaths = new Set();
  for (const name of packages) {
    try {
      for (const path of workspacePaths([name], root)) packagePaths.add(path);
    } catch {
      // A published @supa-media package that is not a workspace member.
    }
  }
  // A unit reached by file is scoped by file; its whole-package pattern would undo that.
  for (const unit of units) packagePaths.delete(`${unit}/**`);
  return { files, apps, packagePaths };
}

/**
 * Is a changed file one the reached code depends on? Tests and docs inside an
 * app are not, unless an entry imports them (the browser harness is a test).
 */
export function reached(file, scope) {
  if (scope.files.has(file)) return true;
  if ([...scope.packagePaths].some((pattern) => file.startsWith(pattern.slice(0, -2)))) return true;
  const app = appOf(file);
  if (!app || !scope.apps.has(app)) return false;
  const inside = file.slice(app.length + 1);
  // A top-level build config (metro, babel, app.config, package.json,
  // tsconfig) can change what the bundle executes; lint, test-runner and
  // store configs cannot, and neither can an asset nothing imports (an
  // imported one is in `files` above).
  if (inside.includes("/")) return false;
  return !/\.md$/.test(inside) && !/^(eslint|jest|prettier)[.\w-]*\.(c?js|mjs|json)$|^eas\.json$/.test(inside);
}
