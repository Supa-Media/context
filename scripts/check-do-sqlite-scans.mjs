#!/usr/bin/env node
/**
 * Guard against new full-table scans in Durable Object SQLite queries (`apps/mcp/src`, and each app package's `object/`).
 *
 * Background (SUPA-245): on 2026-12-16, unindexed and unbounded queries drove ~468M-800M row reads an hour on the
 * busiest workspace object. `scripts/check-unbounded-queries.mjs` only sees Convex; the 15-minute row-read alert cron it
 * replaces could say that a workspace object read too many rows, never which statement. This guard reads the plan
 * instead, before merge:
 *
 *   1. Every SQL string literal there (tests excluded) is collected. `CREATE TABLE`, `CREATE INDEX`,
 *      `CREATE VIRTUAL TABLE` and `ALTER TABLE ... ADD COLUMN` literals build one in-memory schema with the built-in
 *      `node:sqlite` (no install). `${NAME}` in a template resolves when `NAME` is a plain `const` string in the same
 *      file; a few parameterised table names are expanded from `DDL_PARAMS` below.
 *   2. Each `SELECT` / `WITH` / `UPDATE` / `DELETE` / `INSERT` / `REPLACE` literal that prepares against that schema is
 *      run through `EXPLAIN QUERY PLAN`. A plan step `SCAN <table>` or `SCAN <table> USING [COVERING] INDEX <i>` (a full
 *      table or full index walk) is a finding, reported with file, line and enclosing function. Not findings:
 *      `sqlite_*` tables, virtual tables (FTS), `SCAN CONSTANT ROW`, subquery and CTE scans (their tables' own steps
 *      are planned too), and a walk of a partial index (`CREATE INDEX ... WHERE`), which reads only the rows its
 *      predicate keeps (listed by `--list`, not counted: the index's WHERE is the bound its author chose). A statement that does not prepare (prose, fragments, runtime-built SQL) is counted, not judged.
 *   3. `apps/mcp/do-sqlite-scans-baseline.json` locks the per-file count of existing scan steps (a statement that walks
 *      two tables counts two, so fixing one of them shows). A new one fails; removing
 *      one fails until `--write` shrinks the baseline, which never raises it. A scan that is meant (a table of a handful
 *      of rows, a sweep that walks everything on purpose) is annotated with `// full-scan-ok: <reason>` on the line of
 *      the SQL literal or the line before it.
 *
 *   node scripts/check-do-sqlite-scans.mjs              # verify against the baseline
 *   node scripts/check-do-sqlite-scans.mjs --list       # print every scan found
 *   node scripts/check-do-sqlite-scans.mjs --write      # shrink the baseline after removing scans
 *   node scripts/check-do-sqlite-scans.mjs --self-test  # prove the red and green paths, replaying #1008's three scans
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// `node:sqlite` is built in from Node 22.5 and unflagged from 22.13; it still prints an ExperimentalWarning on 22 and
// 24. The warning is noise in a guard's log, so drop only that one before the import.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) => {
  const text = typeof warning === "string" ? warning : warning?.message ?? "";
  const type = typeof rest[0] === "string" ? rest[0] : rest[0]?.type;
  if (type === "ExperimentalWarning" && /SQLite/i.test(text)) return;
  return emitWarning.call(process, warning, ...rest);
};
const { DatabaseSync } = await import("node:sqlite");
process.emitWarning = emitWarning;

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC_REL = "apps/mcp/src";
/** Every folder whose code runs SQL in an object: the gateway's, and each app package's `object/`, which the gateway runs there (`apps/mcp/src/apps/objectApps.js`). */
export function sqlFolders(rootDir) {
  const packages = join(rootDir, "packages");
  const apps = existsSync(packages) ? readdirSync(packages).sort().map((name) => `packages/${name}/object`) : [];
  return [SRC_REL, ...apps].filter((rel) => existsSync(join(rootDir, rel)));
}
export const BASELINE_REL = "apps/mcp/do-sqlite-scans-baseline.json";
const ANNOTATION = /\/\/\s*full-scan-ok\s*:\s*\S+/i;

/**
 * Table names a schema builds from a parameter, expanded to every value it is called with. Keyed by
 * `<file>::<expression>`; an unlisted `${...}` in DDL leaves that statement out of the schema.
 */
const DDL_PARAMS = {
  "apps/mcp/src/texStore/objects.js::objects": ["objects", "tex_objects"],
  "apps/mcp/src/texStore/objects.js::chunks": ["chunks", "tex_chunks"],
};

const STATEMENT = /^(SELECT|WITH|UPDATE|DELETE|INSERT|REPLACE)\b/i;
const DDL = /^(CREATE\s+(TABLE|VIRTUAL\s+TABLE|(UNIQUE\s+)?INDEX)|ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN)\b/i;
const REGEX_BEFORE = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_KEYWORDS = /(?:^|[^\w$])(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

function toPosix(p) {
  return p.split("\\").join("/");
}

/**
 * Tokenise just enough JavaScript to find string literals: comments, `'` and `"` strings, templates with nested
 * `${...}`, and regex literals (so `/['"]/` does not open a string). Returns the literals, each with its offset, and a
 * `code` copy of the source of equal length with comments and literals blanked, for brace and paren matching.
 */
export function scanSource(src) {
  const n = src.length;
  const literals = [];
  const code = src.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (code[k] !== "\n") code[k] = " ";
  };
  const lastSignificant = (i) => {
    let k = i - 1;
    while (k >= 0 && /\s/.test(code[k])) k--;
    return k;
  };

  function skipString(i) {
    const quote = src[i];
    let j = i + 1;
    let text = "";
    while (j < n && src[j] !== quote && src[j] !== "\n") {
      if (src[j] === "\\") {
        text += src[j + 1] === "\n" ? "" : src[j + 1] ?? "";
        j += 2;
        continue;
      }
      text += src[j];
      j++;
    }
    return { end: Math.min(j + 1, n), parts: [text], exprs: [] };
  }

  function skipTemplate(i) {
    let j = i + 1;
    const parts = [""];
    const exprs = [];
    while (j < n && src[j] !== "`") {
      if (src[j] === "\\") {
        parts[parts.length - 1] += src[j + 1] ?? "";
        j += 2;
        continue;
      }
      if (src[j] === "$" && src[j + 1] === "{") {
        const start = j + 2;
        j = walk(start, true);
        exprs.push(src.slice(start, j).trim());
        parts.push("");
        j++;
        continue;
      }
      parts[parts.length - 1] += src[j];
      j++;
    }
    return { end: Math.min(j + 1, n), parts, exprs };
  }

  function skipRegex(i) {
    let j = i + 1;
    let inClass = false;
    while (j < n && src[j] !== "\n") {
      if (src[j] === "\\") {
        j += 2;
        continue;
      }
      if (src[j] === "[") inClass = true;
      else if (src[j] === "]") inClass = false;
      else if (src[j] === "/" && !inClass) break;
      j++;
    }
    j++;
    while (j < n && /[a-z]/i.test(src[j])) j++;
    return j;
  }

  // Walk code from `i`; inside a template expression, stop at its closing brace.
  function walk(i, inExpr) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      const next = src[i + 1];
      if (c === "/" && next === "/") {
        const start = i;
        while (i < n && src[i] !== "\n") i++;
        blank(start, i);
        continue;
      }
      if (c === "/" && next === "*") {
        const start = i;
        i += 2;
        while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
        i = Math.min(i + 2, n);
        blank(start, i);
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        const lit = c === "`" ? skipTemplate(i) : skipString(i);
        literals.push({ index: i, end: lit.end, parts: lit.parts, exprs: lit.exprs });
        blank(i, lit.end);
        i = lit.end;
        continue;
      }
      if (c === "/") {
        const k = lastSignificant(i);
        const before = k < 0 ? "" : code[k];
        if (k < 0 || REGEX_BEFORE.has(before) || REGEX_KEYWORDS.test(code.slice(Math.max(0, k - 10), k + 1).join(""))) {
          const end = skipRegex(i);
          blank(i, end);
          i = end;
          continue;
        }
      }
      if (inExpr) {
        if (c === "{") depth++;
        else if (c === "}") {
          if (depth === 0) return i;
          depth--;
        }
      }
      i++;
    }
    return i;
  }

  walk(0, false);
  // Literals nested inside a template's `${...}` were pushed before the template itself; keep source order.
  literals.sort((a, b) => a.index - b.index);
  return { literals, code: code.join("") };
}

/** `const NAME = <literal>` with nothing else on the right: NAME -> its literal. */
function constantsOf(src, literals) {
  const consts = new Map();
  for (const lit of literals) {
    const head = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*$/.exec(src.slice(Math.max(0, lit.index - 80), lit.index));
    if (!head) continue;
    const tail = src.slice(lit.end, lit.end + 40);
    if (!/^\s*(;|\n\s*(?![+.?:|&]))/.test(tail) && tail.trim() !== "") continue;
    consts.set(head[1], lit);
  }
  return consts;
}

/**
 * SQL the apps' lists build (`apps/mcp/src/apps/objectAsks.js`), which no file spells out: a condition of the same shape
 * stands in, so the statements around it are still judged.
 */
const BUILT = new Map([["appAsks.keptWhere", "kind = 'doc' AND thread_key LIKE 'app:%'"]]);

/** The text of a literal with each `${NAME}` resolved through same-file constants, or null if any stays open. */
function resolve(lit, consts, params, seen = new Set()) {
  let out = lit.parts[0];
  for (let k = 0; k < lit.exprs.length; k++) {
    const expr = lit.exprs[k];
    let value = null;
    if (params && Object.hasOwn(params, expr)) value = params[expr];
    else if (BUILT.has(expr)) value = BUILT.get(expr);
    else if (consts.has(expr) && !seen.has(expr)) {
      seen.add(expr);
      value = resolve(consts.get(expr), consts, params, seen);
      seen.delete(expr);
    }
    if (value === null) return null;
    out += value + lit.parts[k + 1];
  }
  return out;
}

/** Map every `{` / `(` in blanked code to its partner. */
function pairsOf(code) {
  const close = new Map();
  const stack = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "{" || c === "(") stack.push(i);
    else if (c === "}" || c === ")") {
      const open = stack.pop();
      if (open !== undefined) close.set(open, i);
    }
  }
  const open = new Map([...close].map(([o, c]) => [c, o]));
  return { close, open };
}

const KEYWORD_CALLS = new Set(["if", "for", "while", "switch", "catch", "with", "return", "function"]);

/** The name of the innermost named function (declaration, method, or `const name = (...) =>`) enclosing `index`. */
function enclosingFunction(code, pairs, index) {
  const bodies = [];
  for (const [o, c] of pairs.close) if (code[o] === "{" && o < index && c > index) bodies.push(o);
  bodies.sort((a, b) => b - a);
  // An expression-bodied arrow (`const name = (sql) => sql.exec("...")`) in the innermost body, or a statement kept
  // in a constant (`const QUERY = "..."`), names itself.
  const scope = code.slice(bodies[0] ?? 0, index);
  let named = null;
  for (const m of scope.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*$/g)) {
    if (!scope.slice(m.index + m[0].length).includes(";")) named = m[1] ?? m[2];
  }
  if (named !== null) return named;
  for (const o of bodies) {
    let k = o - 1;
    while (k >= 0 && /\s/.test(code[k])) k--;
    let arrow = false;
    if (code[k] === ">" && code[k - 1] === "=") {
      arrow = true;
      k -= 2;
      while (k >= 0 && /\s/.test(code[k])) k--;
    }
    if (code[k] !== ")") continue;
    const parenOpen = pairs.open.get(k);
    if (parenOpen === undefined) continue;
    const before = code.slice(Math.max(0, parenOpen - 120), parenOpen);
    if (arrow) {
      const m = /([A-Za-z_$][\w$]*)\s*(?:=|:)\s*(?:async\s*)?$/.exec(before);
      if (m) return m[1];
      continue;
    }
    const m = /(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*))\s*$/.exec(before);
    if (!m) continue;
    const name = m[1] ?? m[2];
    if (KEYWORD_CALLS.has(name)) continue;
    if (m[2] && !/(^|[\s;{}(),*]|async\s|static\s|get\s|set\s)$/.test(before.slice(0, before.length - m[0].length))) continue;
    return name;
  }
  return "<module>";
}

function sourceFiles(rootDir) {
  const out = [];
  const walkDir = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        if (entry !== "node_modules" && entry !== "__tests__") walkDir(path);
      } else if (/\.(js|mjs|cjs|ts)$/.test(entry) && !/\.(test|spec)\./.test(entry) && !/\.d\.ts$/.test(entry)) {
        out.push(path);
      }
    }
  };
  for (const rel of sqlFolders(rootDir)) walkDir(join(rootDir, rel));
  return out;
}

function loadFiles(rootDir) {
  return sourceFiles(rootDir).map((path) => {
    const rel = toPosix(relative(rootDir, path));
    const src = readFileSync(path, "utf8");
    const { literals, code } = scanSource(src);
    return { rel, src, code, literals, consts: constantsOf(src, literals), lines: src.split("\n") };
  });
}

/**
 * Every SQL statement literal in `apps/mcp/src` with its file, line and enclosing function, `${CONST}` resolved. The
 * daily row-read summary (`scripts/mcp-row-reads.mjs`) uses it to name where a heavy statement shape is written.
 */
export function sqlStatements(rootDir = ROOT) {
  const out = [];
  for (const file of loadFiles(rootDir)) {
    let pairs = null;
    for (const lit of file.literals) {
      if (!STATEMENT.test(lit.parts[0].trimStart())) continue;
      const sql = resolve(lit, file.consts, null);
      if (sql === null) continue;
      pairs ??= pairsOf(file.code);
      const line = file.src.slice(0, lit.index).split("\n").length;
      out.push({ file: file.rel, line, fn: enclosingFunction(file.code, pairs, lit.index), sql });
    }
  }
  return out;
}

/** Find every full-table or full-index scan in `apps/mcp/src` under `rootDir`. */
export function scanRepo(rootDir) {
  const files = loadFiles(rootDir);

  const db = new DatabaseSync(":memory:");
  const ddl = [];
  for (const file of files) {
    for (const lit of file.literals) {
      const raw = lit.parts.join(" ");
      if (!DDL.test(raw.trim())) continue;
      const expanded = expandDdl(file, lit);
      for (const text of expanded) ddl.push(text.trim());
    }
  }
  // Tables, then added columns, then indexes; retry so order across files does not matter.
  const rank = (s) => (/^CREATE\s+(VIRTUAL\s+)?TABLE/i.test(s) ? 0 : /^ALTER/i.test(s) ? 1 : 2);
  let pending = [...new Set(ddl)].sort((a, b) => rank(a) - rank(b));
  let ddlFailed = 0;
  for (let pass = 0; pass < 4 && pending.length > 0; pass++) {
    const failed = [];
    for (const stmt of pending) {
      try {
        db.exec(stmt);
      } catch {
        failed.push(stmt);
      }
    }
    if (failed.length === pending.length) break;
    pending = failed;
  }
  ddlFailed = pending.length;

  const master = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master").all();
  const tables = new Set(master.filter((r) => r.type === "table").map((r) => r.name.toLowerCase()));
  const virtual = new Set(
    master.filter((r) => r.type === "table" && /^CREATE\s+VIRTUAL/i.test(r.sql ?? "")).map((r) => r.name.toLowerCase()),
  );
  const partial = new Set(
    master.filter((r) => r.type === "index" && /\bWHERE\b/i.test(r.sql ?? "")).map((r) => r.name.toLowerCase()),
  );

  const stats = { files: files.length, ddl: ddl.length, ddlFailed, tables: tables.size, planned: 0, dynamic: 0, unplanned: 0, annotated: 0 };
  const scans = [];
  const partials = [];
  for (const file of files) {
    let pairs = null;
    for (const lit of file.literals) {
      const head = lit.parts[0].trimStart();
      if (!STATEMENT.test(head)) continue;
      const text = resolve(lit, file.consts, null);
      if (text === null) {
        stats.dynamic++;
        continue;
      }
      let plan;
      try {
        plan = db.prepare(`EXPLAIN QUERY PLAN ${text}`).all().map((r) => r.detail);
      } catch {
        stats.unplanned++;
        continue;
      }
      stats.planned++;
      const { steps: found, partialWalks } = scanSteps(plan, text, { tables, virtual, partial });
      if (found.length === 0 && partialWalks.length === 0) continue;
      const line = file.src.slice(0, lit.index).split("\n").length;
      pairs ??= pairsOf(file.code);
      const where = { file: file.rel, line, fn: enclosingFunction(file.code, pairs, lit.index), sql: text.replace(/\s+/g, " ").trim() };
      if (partialWalks.length > 0) partials.push({ ...where, steps: partialWalks });
      if (found.length === 0) continue;
      if (ANNOTATION.test(file.lines[line - 1] ?? "") || ANNOTATION.test(file.lines[line - 2] ?? "")) {
        stats.annotated++;
        continue;
      }
      scans.push({ ...where, steps: found });
    }
  }
  db.close();
  return { scans, partials, stats };
}

function expandDdl(file, lit) {
  const plain = resolve(lit, file.consts, null);
  if (plain !== null) return [plain];
  const keyed = Object.entries(DDL_PARAMS).filter(([key]) => key.startsWith(`${file.rel}::`));
  if (keyed.length === 0) return [];
  const names = keyed.map(([key]) => key.slice(file.rel.length + 2));
  const width = Math.max(...keyed.map(([, values]) => values.length));
  const out = [];
  for (let k = 0; k < width; k++) {
    const params = Object.fromEntries(names.map((name, j) => [name, keyed[j][1][k] ?? keyed[j][1][0]]));
    const text = resolve(lit, file.consts, params);
    if (text !== null) out.push(text);
  }
  return out;
}

/** The plan steps of one statement that walk a whole table or a whole (non-partial) index. */
export function scanSteps(plan, sql, { tables, virtual, partial }) {
  const out = [];
  const partialWalks = [];
  for (const detail of plan) {
    const m = /^SCAN (\S+)(?: USING (?:COVERING )?INDEX (\S+))?/.exec(detail);
    if (!m) continue;
    if (detail.startsWith("SCAN CONSTANT ROW") || /VIRTUAL TABLE/.test(detail)) continue;
    const table = tableOf(m[1], sql, tables);
    if (table === null) continue; // a subquery or CTE: its own tables are planned as their own steps
    if (table.startsWith("sqlite_") || virtual.has(table)) continue;
    const step = m[1].toLowerCase() === table ? detail : `${detail} (${table})`;
    if (m[2] && partial.has(m[2].toLowerCase())) partialWalks.push(step);
    else out.push(step);
  }
  return { steps: out, partialWalks };
}

function tableOf(name, sql, tables) {
  const lower = name.toLowerCase();
  if (tables.has(lower)) return lower;
  const escaped = name.replace(/[$]/g, "\\$&");
  const re = new RegExp(`\\b([A-Za-z_][\\w]*)\\s+(?:AS\\s+)?${escaped}\\b`, "gi");
  let m;
  while ((m = re.exec(sql))) {
    if (tables.has(m[1].toLowerCase())) return m[1].toLowerCase();
  }
  return null;
}

function countByFile(scans) {
  const counts = {};
  for (const scan of scans) counts[scan.file] = (counts[scan.file] ?? 0) + scan.steps.length;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export const describe = (s) => `${s.file}:${s.line} in ${s.fn}(): [${s.steps.join(" | ")}] ${s.sql.slice(0, 140)}`;

export function checkRepo(rootDir) {
  const { scans, partials, stats } = scanRepo(rootDir);
  const baselinePath = join(rootDir, BASELINE_REL);
  if (!existsSync(baselinePath)) {
    return { ok: false, scans, partials, stats, errors: [`Missing ${BASELINE_REL}. Run: node scripts/check-do-sqlite-scans.mjs --write`] };
  }
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")).scans ?? {};
  const counts = countByFile(scans);
  const errors = [];
  for (const [file, count] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (count <= allowed) continue;
    const here = scans.filter((s) => s.file === file).map((s) => `\n      ${describe(s)}`).join("");
    errors.push(
      `${file}: ${count} full scan(s), baseline allows ${allowed}. Add an index the WHERE / ORDER BY can SEARCH, bound ` +
        `the walk, or annotate a deliberate one with '// full-scan-ok: <reason>':${here}`,
    );
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const actual = counts[file] ?? 0;
    if (actual < allowed) {
      errors.push(
        `${file}: baseline lists ${allowed} full scan(s) but the code now has ${actual}. ` +
          `Run 'node scripts/check-do-sqlite-scans.mjs --write' to shrink the baseline.`,
      );
    }
  }
  return { ok: errors.length === 0, scans, partials, stats, errors };
}

export function writeBaseline(rootDir, { allowInit = false } = {}) {
  const baselinePath = join(rootDir, BASELINE_REL);
  const { scans } = scanRepo(rootDir);
  const counts = countByFile(scans);
  if (existsSync(baselinePath) && !allowInit) {
    const prev = JSON.parse(readFileSync(baselinePath, "utf8")).scans ?? {};
    const raised = Object.entries(counts)
      .filter(([file, count]) => count > (prev[file] ?? 0))
      .map(([file, count]) => `${file} (${prev[file] ?? 0} -> ${count})`);
    if (raised.length > 0) {
      return { ok: false, error: `Refusing to raise the DO SQLite scan baseline for: ${raised.join(", ")}.` };
    }
  }
  mkdirSync(dirname(baselinePath), { recursive: true });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const payload = {
    _comment:
      "Full-table / full-index scans in Durable Object SQLite queries, per file. Only shrinks: node scripts/check-do-sqlite-scans.mjs --write",
    scans: counts,
  };
  writeFileSync(baselinePath, JSON.stringify(payload, null, 2) + "\n");
  return { ok: true, message: `Wrote ${BASELINE_REL}: ${total} scan steps across ${Object.keys(counts).length} files.` };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const started = performance.now();
  if (args.has("--self-test")) {
    const { runSelfTest } = await import("./check-do-sqlite-scans.self-test.mjs");
    runSelfTest({ BASELINE_REL, checkRepo, describe, writeBaseline });
  } else if (args.has("--write")) {
    const w = writeBaseline(ROOT, { allowInit: args.has("--init") });
    if (!w.ok) {
      console.error(w.error);
      process.exit(1);
    }
    console.log(w.message);
  } else {
    const res = checkRepo(ROOT);
    const ms = Math.round(performance.now() - started);
    const s = res.stats;
    if (args.has("--list")) {
      for (const scan of res.scans) console.log(describe(scan));
      for (const walk of res.partials) console.log(`partial index walk (not counted): ${describe(walk)}`);
    }
    const summary =
      `${s.files} files, ${s.tables} tables, ${s.planned} statements planned (${s.dynamic} built at runtime, ` +
      `${s.unplanned} not SQL or not preparable), ${res.scans.length} statements with ${res.scans.reduce((n, x) => n + x.steps.length, 0)} scan steps, ` +
      `${res.partials.length} partial index walks, ${s.annotated} annotated, ${ms} ms`;
    if (!res.ok) {
      console.error("Durable Object SQLite scan guard failed:");
      for (const err of res.errors) console.error("  - " + err);
      console.error(summary);
      process.exit(1);
    }
    console.log(`check-do-sqlite-scans: PASS (${summary})`);
  }
}
