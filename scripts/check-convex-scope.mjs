#!/usr/bin/env node
/**
 * Convex keeps sign-in and auth only (Dev, 2026-11-26; projects/off-convex in @supa). Everything else is
 * leaving for Durable Objects, R2, Analytics Engine or D1, so nothing new may land in Convex on the way out.
 * Dev, 2026-12-08, on finding that new pull requests still added Convex tables: "fix this".
 *
 * `apps/convex/scope.json` lists every Convex table with its indexes, every exported Convex function (by file)
 * and every HTTP route. Its `auth` block names what counts as sign-in: tables, function files and routes. The
 * check fails when:
 *
 *   - the code has a table, index, function or route the list does not, outside sign-in. The way to keep it is
 *     to put the state somewhere else. A sign-in addition passes once listed (`--write` lists it);
 *   - the list names something the code no longer has (`--write` drops it, so the list only shrinks);
 *   - against the base commit (`BASE_SHA`), the list gained an entry outside sign-in, or the `auth` block grew,
 *     and the pull request description (`TEX_PR_BODY`) has no line quoting Dev:
 *
 *       Convex scope raised on the owner's call: <Dev's own words, and where they said them>
 *
 *     `--write --raise` lists such an addition; only that line lets it merge.
 *
 * Fields added to an existing table are not counted: a field rides on a table that is already listed, and the
 * table leaves whole.
 *
 * What is read, offline, with no install: `defineTable(` keys and their `.index(` / `.searchIndex(` /
 * `.vectorIndex(` names in `apps/convex/schema.ts` and `apps/convex/functions/**`; `export const <name> =
 * <builder>(` for Convex's builders and this repository's `rowWatch` wrappers; `http.route({ path: … })` and the
 * `["/path", handler]` route tables a `…ROUTES` list holds.
 *
 *   node scripts/check-convex-scope.mjs                  # BASE_SHA, TEX_PR_BODY when set
 *   node scripts/check-convex-scope.mjs --write          # list sign-in additions, drop what is gone
 *   node scripts/check-convex-scope.mjs --write --raise  # also list additions outside sign-in (needs the line)
 *   node scripts/check-convex-scope.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONVEX = "apps/convex";
const SCOPE = `${CONVEX}/scope.json`;
export const OWNER_LINE = /^\s*Convex scope raised on the owner's call:\s*\S.{9,}$/m;

const BUILDERS = [
  "query",
  "mutation",
  "action",
  "internalQuery",
  "internalMutation",
  "internalAction",
  "httpAction",
  "internalMutationMirrored",
  "internalMutationUnlessNarrows",
  "internalMutationWriteBehind",
  "internalMutationAfterTakeAway",
];
const FUNCTION = new RegExp(`^export const (\\w+)\\s*=\\s*(?:${BUILDERS.join("|")})\\s*\\(`, "gm");
const TABLE = /^\s*"?(\w+)"?\s*:\s*defineTable\(/;
const INDEX = /\.(?:index|searchIndex|vectorIndex)\(\s*"([^"]+)"/g;
const ROUTE_PATH = /\.route\(\s*\{\s*path:\s*(?:"(\/[^"]*)"|([A-Z][A-Z0-9_]+))/g;
const ROUTE_TUPLE = /\[\s*"(\/[^"]*)"\s*,/g;
const SKIP_DIR = new Set(["node_modules", "_generated", "__tests__", "test", "tests", "dist"]);
const SKIP_FILE = /\.(?:test|spec)\.ts$|^(?:test\.setup|testImpact\.setup|vitest\.config)\.ts$|\.d\.ts$/;

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIR.has(name) && !name.startsWith(".")) sourceFiles(full, out);
    } else if (name.endsWith(".ts") && !SKIP_FILE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Strips `//` and `/* *\/` comments so an example in a doc comment is not counted. */
export function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** What one file adds to the inventory. `file` is relative to `apps/convex`. */
export function readFile(file, text, into = { tables: {}, functions: {}, routes: [] }) {
  const src = code(text);
  if (file === "schema.ts" || file.startsWith("functions/")) {
    let table = null;
    for (const line of src.split("\n")) {
      const start = TABLE.exec(line);
      if (start) {
        table = start[1];
        into.tables[table] ??= [];
      }
      if (table) for (const m of line.matchAll(INDEX)) into.tables[table].push(m[1]);
    }
  }
  const names = [...src.matchAll(FUNCTION)].map((m) => m[1]);
  if (names.length) into.functions[file] = [...(into.functions[file] ?? []), ...names];
  for (const m of src.matchAll(ROUTE_PATH)) into.routes.push(m[1] ?? m[2]);
  if (/ROUTES\b/.test(src)) for (const m of src.matchAll(ROUTE_TUPLE)) into.routes.push(m[1]);
  return into;
}

function sorted(inv) {
  const tables = Object.fromEntries(Object.keys(inv.tables).sort().map((t) => [t, [...new Set(inv.tables[t])].sort()]));
  const functions = Object.fromEntries(
    Object.keys(inv.functions).sort().map((f) => [f, [...new Set(inv.functions[f])].sort()]),
  );
  return { tables, functions, routes: [...new Set(inv.routes)].sort() };
}

/** Every table, index, function and route in `apps/convex` as it is on disk. */
export function inventory(root = ROOT) {
  const dir = join(root, CONVEX);
  const inv = { tables: {}, functions: {}, routes: [] };
  for (const full of sourceFiles(dir)) readFile(relative(dir, full).split("\\").join("/"), readFileSync(full, "utf8"), inv);
  return sorted(inv);
}

/** One flat key per item, so two inventories compare as sets. */
export function keys(inv) {
  const out = new Set();
  for (const [t, idx] of Object.entries(inv.tables ?? {})) {
    out.add(`table ${t}`);
    for (const i of idx) out.add(`index ${t}.${i}`);
  }
  for (const [f, names] of Object.entries(inv.functions ?? {})) for (const n of names) out.add(`function ${f}:${n}`);
  for (const r of inv.routes ?? []) out.add(`route ${r}`);
  return out;
}

/** True when `key` is sign-in, as the scope's `auth` block names it. */
export function isAuth(key, auth) {
  const [kind, rest] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
  if (kind === "table") return auth.tables.includes(rest);
  if (kind === "index") return auth.tables.includes(rest.slice(0, rest.indexOf(".")));
  if (kind === "function") return auth.functionFiles.includes(rest.slice(0, rest.lastIndexOf(":")));
  return auth.routes.includes(rest);
}

/** What is wrong between the code and the list. */
export function compare(codeInv, scope) {
  const have = keys(codeInv);
  const listed = keys(scope);
  const problems = [];
  for (const key of have) {
    if (listed.has(key)) continue;
    problems.push(
      isAuth(key, scope.auth)
        ? `${key}: sign-in, not yet listed. Run node scripts/check-convex-scope.mjs --write.`
        : `${key}: new Convex state outside sign-in. Convex keeps sign-in only; put it in a Durable Object, R2, Analytics Engine or D1.`,
    );
  }
  for (const key of listed) if (!have.has(key)) problems.push(`${key}: listed but gone from the code. Run node scripts/check-convex-scope.mjs --write.`);
  return problems;
}

/** Entries the list gained against `base` that need Dev's line: outside sign-in, or a wider `auth` block. */
export function raised(scope, base) {
  if (!base) return [];
  const before = keys(base);
  const out = [...keys(scope)].filter((key) => !before.has(key) && !isAuth(key, base.auth));
  for (const part of ["tables", "functionFiles", "routes"]) {
    for (const entry of scope.auth[part]) if (!base.auth[part].includes(entry)) out.push(`auth.${part} ${entry}`);
  }
  return out;
}

/** The scope `--write` produces: the code's items that are listed, sign-in, or (with `raise`) anything. */
export function rewrite(codeInv, scope, raise) {
  const listed = keys(scope);
  const keep = (key) => listed.has(key) || raise || isAuth(key, scope.auth);
  const next = { tables: {}, functions: {}, routes: [] };
  for (const [t, idx] of Object.entries(codeInv.tables)) {
    if (!keep(`table ${t}`)) continue;
    next.tables[t] = idx.filter((i) => keep(`index ${t}.${i}`));
  }
  for (const [f, names] of Object.entries(codeInv.functions)) {
    const kept = names.filter((n) => keep(`function ${f}:${n}`));
    if (kept.length) next.functions[f] = kept;
  }
  next.routes = codeInv.routes.filter((r) => keep(`route ${r}`));
  return { about: scope.about, auth: scope.auth, ...sorted(next) };
}

/** The list as written: one line per table and per file, routes a few to a line, so it stays a readable size. */
export function format(scope) {
  const j = (value) => JSON.stringify(value);
  const lines = (entries) => entries.map(([k, v]) => `    ${j(k)}: ${j(v)}`).join(",\n");
  const chunks = [];
  for (let i = 0; i < scope.routes.length; i += 6) chunks.push(`    ${scope.routes.slice(i, i + 6).map(j).join(", ")}`);
  const auth = Object.entries(scope.auth).map(([k, v]) => `    ${j(k)}: ${j(v)}`).join(",\n");
  return [
    "{",
    `  "about": [\n${scope.about.map((a) => `    ${j(a)}`).join(",\n")}\n  ],`,
    `  "auth": {\n${auth}\n  },`,
    `  "tables": {\n${lines(Object.entries(scope.tables))}\n  },`,
    `  "functions": {\n${lines(Object.entries(scope.functions))}\n  },`,
    `  "routes": [\n${chunks.join(",\n")}\n  ]`,
    "}",
    "",
  ].join("\n");
}

function baseScope() {
  const sha = process.env.BASE_SHA;
  if (!sha) return null;
  try {
    return JSON.parse(execFileSync("git", ["show", `${sha}:${SCOPE}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null; // The base has no list yet: this is the pull request that adds it.
  }
}

function selfTest() {
  const auth = { tables: ["signInCodes"], functionFiles: ["functions/signIn.ts"], routes: ["/gateway/session"] };
  const schema = `export const t = {\n  signInCodes: defineTable({}).index("by_code", ["code"]),\n  plans: defineTable({})\n    .index("by_workspace", ["w"]),\n};\n`;
  const fns = `// export const fake = query({})\nexport const list = query({ handler: async () => [] });\nexport const helper = 3;\n`;
  const http = `http.route({ path: "/gateway/session", method: "POST", handler });\nhttp.route({ path: DEV_PATH, method: "POST", handler });\nexport const ROUTES = [["/gateway/bots/mail", h]];\n`;
  const inv = sorted(
    [["functions/lib/schema/t.ts", schema], ["functions/plans.ts", fns], ["http.ts", http]].reduce(
      (acc, [f, t]) => readFile(f, t, acc),
      { tables: {}, functions: {}, routes: [] },
    ),
  );
  const expect = (ok, what) => {
    if (!ok) throw new Error(`self-test: ${what}`);
  };
  expect(JSON.stringify(inv.tables) === JSON.stringify({ plans: ["by_workspace"], signInCodes: ["by_code"] }), "reads tables and indexes");
  expect(JSON.stringify(inv.functions) === JSON.stringify({ "functions/plans.ts": ["list"] }), "reads functions, not comments or constants");
  expect(JSON.stringify(inv.routes) === JSON.stringify(["/gateway/bots/mail", "/gateway/session", "DEV_PATH"]), "reads routes");
  const scope = { about: [], auth, ...inv };
  expect(compare(inv, scope).length === 0, "a matching list passes");

  // Sabotage: each kind of new state outside sign-in fails.
  const grow = (mutate) => {
    const copy = structuredClone(inv);
    mutate(copy);
    return compare(copy, scope);
  };
  expect(grow((c) => (c.tables.testAccounts = [])).some((p) => p.startsWith("table testAccounts: new Convex state")), "a new table fails");
  expect(grow((c) => c.tables.plans.push("by_error")).some((p) => p.startsWith("index plans.by_error: new")), "a new index fails");
  expect(grow((c) => c.functions["functions/plans.ts"].push("more")).some((p) => p.includes("new Convex state")), "a new function fails");
  expect(grow((c) => c.routes.push("/gateway/new")).some((p) => p.includes("new Convex state")), "a new route fails");
  // Sign-in additions are not refused, only asked to be listed.
  const signIn = grow((c) => c.tables.signInCodes.push("by_user"));
  expect(signIn.length === 1 && signIn[0].includes("sign-in, not yet listed"), "a sign-in index is listed, not refused");
  // The list only shrinks.
  expect(grow((c) => (c.tables.plans = [])).some((p) => p.includes("listed but gone")), "a gone entry fails until dropped");
  // --write lists sign-in additions and drops gone entries, but never lists new state outside sign-in.
  const next = structuredClone(inv);
  next.tables.signInCodes.push("by_user");
  next.tables.audit = [];
  delete next.tables.plans;
  const written = rewrite(next, scope, false);
  expect(written.tables.signInCodes.includes("by_user") && !written.tables.audit && !written.tables.plans, "--write lists sign-in only");
  expect(rewrite(next, scope, true).tables.audit, "--write --raise lists it");
  // Against the base: a raised entry or a wider auth block needs Dev's line.
  expect(raised(rewrite(next, scope, true), scope).includes("table audit"), "a raise is seen against the base");
  expect(raised(written, scope).length === 0, "a sign-in addition is no raise");
  expect(raised({ ...scope, auth: { ...auth, tables: [...auth.tables, "plans"] } }, scope).includes("auth.tables plans"), "a wider auth block is a raise");
  expect(OWNER_LINE.test("x\nConvex scope raised on the owner's call: Dev, \"keep it\", thread t_1\n"), "the line is read");
  expect(!OWNER_LINE.test("Convex scope raised on the owner's call:"), "an empty line is not enough");
  expect(JSON.stringify(JSON.parse(format(scope))) === JSON.stringify(scope), "the written list reads back the same");
  console.log("check-convex-scope: self-test passed");
}

function main(args) {
  if (args.includes("--self-test")) return selfTest();
  const scope = JSON.parse(readFileSync(join(ROOT, SCOPE), "utf8"));
  const inv = inventory();
  if (args.includes("--write")) {
    const next = rewrite(inv, scope, args.includes("--raise"));
    writeFileSync(join(ROOT, SCOPE), format(next));
    console.log(`check-convex-scope: wrote ${SCOPE}`);
    const left = compare(inv, next);
    for (const p of left) console.error(`  ${p}`);
    process.exitCode = left.length ? 1 : 0;
    return;
  }
  const problems = compare(inv, scope);
  const up = raised(scope, baseScope());
  if (up.length && !OWNER_LINE.test(process.env.TEX_PR_BODY ?? "")) {
    for (const key of up) problems.push(`${key}: added to ${SCOPE} without Dev's call. Add "Convex scope raised on the owner's call: <Dev's words, and where>" to the description, or keep the state out of Convex.`);
  }
  if (problems.length) {
    console.error(`check-convex-scope: ${problems.length} problem(s). Convex keeps sign-in and auth only (projects/off-convex).`);
    for (const p of problems) console.error(`  ${p}`);
    process.exitCode = 1;
    return;
  }
  const k = keys(scope);
  console.log(`check-convex-scope: ${k.size} listed Convex entries, nothing new outside sign-in.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
