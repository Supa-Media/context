#!/usr/bin/env node
/**
 * Guard against introducing new unbounded Convex reads (.collect() / full-table scans) or
 * unbounded Convex cron jobs.
 *
 * Background: on 2026-12-16, unused/unindexed features drove ~468M-800M row reads/hour on the
 * busiest workspace object, degrading the whole app. To make sure no pull request can ever
 * re-introduce runaway reads in Convex:
 *
 *   1. `apps/convex/unbounded-queries-baseline.json` locks the exact per-file count of existing
 *      `.collect()` calls in `apps/convex/functions/`. Any NEW `.collect()` fails CI — use
 *      `.withIndex(...)` + `.take(N)` or `.paginate(...)` instead. Unindexed full-table scans
 *      (`db.query(...).collect()` without `.withIndex`) are called out explicitly.
 *   2. The baseline only shrinks: removing an existing `.collect()` fails until you run
 *      `node scripts/check-unbounded-queries.mjs --write` to lower the baseline.
 *   3. Any new Convex cron job (`crons.interval`, `crons.cron`, `crons.hourly`, `crons.daily`,
 *      `crons.weekly`, `crons.monthly`) not in the baseline fails unless annotated with an
 *      explicit `// bounded-read: <reason>` comment on the same or immediately preceding line.
 *
 * Pure Node built-ins only (no install).
 *
 *   node scripts/check-unbounded-queries.mjs             # verify against baseline
 *   node scripts/check-unbounded-queries.mjs --write     # shrink baseline after removing calls
 *   node scripts/check-unbounded-queries.mjs --self-test # prove red and green paths work
 */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASELINE_REL = "apps/convex/unbounded-queries-baseline.json";
const FUNCTIONS_REL = "apps/convex/functions";
const CRONS_REL = "apps/convex/crons.ts";

const CRON_CALL = /\bcrons\.(interval|cron|hourly|daily|weekly|monthly)\s*\(\s*["'`]([^"'`]+)["'`]/g;
const BOUNDED_COMMENT = /\/\/\s*bounded-read\s*:\s*\S+/i;

function toPosix(p) {
  return p.split("\\").join("/");
}

/**
 * Strip JS/TS comments and string/template literals while preserving line breaks so line numbers
 * remain exact. Used for scanning `.collect()` without false positives from comments or strings.
 */
export function stripCommentsAndStrings(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    // Line comment
    if (c === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < n && src[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    // Block comment
    if (c === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    // Single or double quoted string
    if (c === "'" || c === '"') {
      const quote = c;
      out += " ";
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < n) {
          out += src[i + 1] === "\n" ? "\n" : "  ";
          i += 2;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < n) {
        out += " ";
        i++;
      }
      continue;
    }
    // Template literal (preserve ${...} expressions? Simple conservative blanking of literal text)
    if (c === "`") {
      out += " ";
      i++;
      while (i < n && src[i] !== "`") {
        if (src[i] === "\\" && i + 1 < n) {
          out += src[i + 1] === "\n" ? "\n" : "  ";
          i += 2;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < n) {
        out += " ";
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

function walkTsFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "__tests__" || entry === "node_modules" || entry === "_generated") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (
      (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx") &&
      !entry.endsWith(".d.ts")
    ) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Scan one TypeScript file for `.collect()` calls and determine whether each is an unindexed
 * full-table scan (`.query(...)` chained to `.collect()` without `.withIndex` or `.withSearchIndex`).
 */
export function scanCollects(src) {
  const clean = stripCommentsAndStrings(src);
  const re = /\.collect\s*\(\s*\)/g;
  const hits = [];
  let m;
  while ((m = re.exec(clean)) !== null) {
    const idx = m.index;
    const line = lineNumberAt(clean, idx);
    // Inspect the chain immediately preceding .collect() back to the previous statement boundary.
    const windowStart = Math.max(0, idx - 600);
    const prefix = clean.slice(windowStart, idx);
    const boundary = Math.max(
      prefix.lastIndexOf(";"),
      prefix.lastIndexOf("{"),
      prefix.lastIndexOf("}"),
    );
    const chain = boundary >= 0 ? prefix.slice(boundary + 1) : prefix;
    const hasQuery = /\.query\s*\(/.test(chain);
    const hasIndex = /\.withIndex\s*\(|\.withSearchIndex\s*\(/.test(chain);
    hits.push({ line, unindexed: hasQuery && !hasIndex });
  }
  return hits;
}

/**
 * Scan `apps/convex/crons.ts` for cron registrations and check whether each has an explicit
 * `// bounded-read: <reason>` comment on the same or immediately preceding line.
 */
export function scanCrons(src) {
  const lines = src.split("\n");
  const jobs = [];
  // Strip block comments for matching, but inspect raw lines for bounded-read comment.
  let m;
  CRON_CALL.lastIndex = 0;
  while ((m = CRON_CALL.exec(src)) !== null) {
    const line = lineNumberAt(src, m.index);
    const rawLine = lines[line - 1] ?? "";
    const prevLine = line >= 2 ? lines[line - 2] ?? "" : "";
    // Skip if the registration itself is commented out
    if (/^\s*\/\//.test(rawLine) || /^\s*\*/.test(rawLine)) continue;
    const hasBoundedComment = BOUNDED_COMMENT.test(rawLine) || BOUNDED_COMMENT.test(prevLine);
    jobs.push({ name: m[2], method: m[1], line, hasBoundedComment });
  }
  return jobs;
}

export function scanRepo(rootDir) {
  const collect = {};
  const collectDetails = {};
  const fnDir = join(rootDir, FUNCTIONS_REL);
  for (const file of walkTsFiles(fnDir)) {
    const rel = toPosix(relative(rootDir, file));
    const hits = scanCollects(readFileSync(file, "utf8"));
    if (hits.length > 0) {
      collect[rel] = hits.length;
      collectDetails[rel] = hits;
    }
  }

  const cronsPath = join(rootDir, CRONS_REL);
  const cronJobs = existsSync(cronsPath) ? scanCrons(readFileSync(cronsPath, "utf8")) : [];
  return { collect, collectDetails, cronJobs };
}

export function checkRepo(rootDir) {
  const baselinePath = join(rootDir, BASELINE_REL);
  if (!existsSync(baselinePath)) {
    return {
      ok: false,
      errors: [`Missing baseline file ${BASELINE_REL}. Run: node scripts/check-unbounded-queries.mjs --write`],
    };
  }
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const baseCollect = baseline.collect ?? {};
  const baseCrons = new Set(baseline.crons ?? []);
  const { collect, collectDetails, cronJobs } = scanRepo(rootDir);

  const errors = [];

  // 1. Check for new or increased .collect() calls
  for (const [file, count] of Object.entries(collect).sort(([a], [b]) => a.localeCompare(b))) {
    const allowed = baseCollect[file] ?? 0;
    if (count > allowed) {
      const hits = collectDetails[file] ?? [];
      const unindexedLines = hits.filter((h) => h.unindexed).map((h) => h.line);
      const allLines = hits.map((h) => h.line).join(", ");
      const unindexedNote =
        unindexedLines.length > 0
          ? ` (includes UNINDEXED full-table scan at line(s) ${unindexedLines.join(", ")})`
          : "";
      errors.push(
        `${file}: has ${count} .collect() call(s), baseline allows ${allowed} [lines: ${allLines}]${unindexedNote}. ` +
          `Replace with .withIndex(...) + .take(N) or .paginate(...) so reads stay bounded.`,
      );
    }
  }

  // 2. Check for stale baseline entries (baseline must only shrink)
  for (const [file, allowed] of Object.entries(baseCollect).sort(([a], [b]) => a.localeCompare(b))) {
    const actual = collect[file] ?? 0;
    if (actual < allowed) {
      errors.push(
        `${file}: baseline lists ${allowed} .collect() call(s) but code now has ${actual}. ` +
          `Run 'node scripts/check-unbounded-queries.mjs --write' to shrink the baseline.`,
      );
    }
  }

  // 3. Check Convex cron jobs
  const seenCronNames = new Set();
  for (const job of cronJobs) {
    seenCronNames.add(job.name);
    if (!baseCrons.has(job.name) && !job.hasBoundedComment) {
      errors.push(
        `${CRONS_REL}:${job.line}: new cron "${job.name}" (crons.${job.method}) has no explicit read bound. ` +
          `Ensure its handler bounds all reads with .withIndex(...) + .take(N) and add '// bounded-read: <reason>' above it.`,
      );
    }
  }
  for (const name of [...baseCrons].sort()) {
    if (!seenCronNames.has(name)) {
      errors.push(
        `${CRONS_REL}: baseline lists removed cron "${name}". ` +
          `Run 'node scripts/check-unbounded-queries.mjs --write' to shrink the baseline.`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

function writeBaseline(rootDir, { allowInit = false } = {}) {
  const baselinePath = join(rootDir, BASELINE_REL);
  const { collect, cronJobs } = scanRepo(rootDir);
  const existed = existsSync(baselinePath);

  if (existed && !allowInit) {
    const prev = JSON.parse(readFileSync(baselinePath, "utf8"));
    const prevCollect = prev.collect ?? {};
    const prevCrons = new Set(prev.crons ?? []);
    const raised = [];
    for (const [file, count] of Object.entries(collect)) {
      const old = prevCollect[file] ?? 0;
      if (count > old) raised.push(`${file} (${old} -> ${count})`);
    }
    if (raised.length > 0) {
      console.error(
        "Refusing to raise unbounded-queries baseline for: " +
          raised.join(", ") +
          ". Replace new .collect() calls with .withIndex(...) + .take(N) or .paginate(...).",
      );
      process.exit(1);
    }
    const newUnannotated = cronJobs.filter((j) => !prevCrons.has(j.name) && !j.hasBoundedComment);
    if (newUnannotated.length > 0) {
      console.error(
        "Refusing to add unannotated cron(s) to baseline: " +
          newUnannotated.map((j) => j.name).join(", ") +
          ". Add '// bounded-read: <reason>' above the cron registration.",
      );
      process.exit(1);
    }
  }

  const sortedCollect = Object.fromEntries(
    Object.entries(collect).sort(([a], [b]) => a.localeCompare(b)),
  );
  const existingCrons = existed
    ? new Set(JSON.parse(readFileSync(baselinePath, "utf8")).crons ?? [])
    : null;
  const crons = existed && !allowInit
    ? [...new Set(cronJobs.map((j) => j.name).filter((n) => existingCrons.has(n)))].sort()
    : [...new Set(cronJobs.map((j) => j.name))].sort();

  const payload = {
    collect: sortedCollect,
    crons,
  };
  writeFileSync(baselinePath, JSON.stringify(payload, null, 2) + "\n");
  const totalCollects = Object.values(sortedCollect).reduce((a, b) => a + b, 0);
  console.log(
    `Wrote ${BASELINE_REL}: ${totalCollects} .collect() calls across ${Object.keys(sortedCollect).length} files, ${crons.length} baseline crons.`,
  );
}

function assert(cond, msg) {
  if (!cond) throw new Error(`self-test failed: ${msg}`);
}

function runSelfTest() {
  const dir = mkdtempSync(join(tmpdir(), "unbounded-query-guard-"));
  try {
    mkdirSync(join(dir, "apps/convex/functions"), { recursive: true });

    const baselineFile = join(dir, BASELINE_REL);
    const sampleFn = join(dir, "apps/convex/functions/sample.ts");
    const cronFile = join(dir, CRONS_REL);

    writeFileSync(
      sampleFn,
      [
        "// commented .collect() should be ignored",
        'const label = "string .collect() should be ignored";',
        "export async function good(ctx: any) {",
        '  return await ctx.db.query("notes").withIndex("by_ws", (q: any) => q.eq("ws", 1)).take(50);',
        "}",
        "export async function legacy(ctx: any) {",
        '  return await ctx.db.query("notes").withIndex("by_ws", (q: any) => q.eq("ws", 1)).collect();',
        "}",
      ].join("\n"),
    );
    writeFileSync(
      cronFile,
      [
        'crons.interval("existing sweep", { hours: 1 }, internal.sweep, {});',
      ].join("\n"),
    );
    writeFileSync(
      baselineFile,
      JSON.stringify({
        collect: { "apps/convex/functions/sample.ts": 1 },
        crons: ["existing sweep"],
      }),
    );

    // 1. Clean baseline passes
    let res = checkRepo(dir);
    assert(res.ok, `clean baseline should pass, got: ${res.errors.join("; ")}`);

    // 2. New unindexed full-table .collect() fails and names unindexed scan
    writeFileSync(
      join(dir, "apps/convex/functions/bad.ts"),
      'export const scan = (ctx: any) => ctx.db.query("notes").collect();\n',
    );
    res = checkRepo(dir);
    assert(!res.ok, "new unindexed .collect() must fail");
    assert(
      res.errors.some((e) => e.includes("bad.ts") && e.includes("UNINDEXED full-table scan")),
      `expected unindexed full-table scan error, got: ${res.errors.join("; ")}`,
    );
    rmSync(join(dir, "apps/convex/functions/bad.ts"));

    // 3. Adding a second .collect() to an existing baseline file fails
    writeFileSync(
      sampleFn,
      [
        "export async function a(ctx: any) { return ctx.db.query('t').withIndex('i').collect(); }",
        "export async function b(ctx: any) { return ctx.db.query('t').withIndex('i').collect(); }",
      ].join("\n"),
    );
    res = checkRepo(dir);
    assert(!res.ok, "raising .collect() count in existing file must fail");

    // 4. Shrinking .collect() without updating baseline fails (forces baseline shrink)
    writeFileSync(
      sampleFn,
      "export async function a(ctx: any) { return ctx.db.query('t').withIndex('i').take(20); }\n",
    );
    res = checkRepo(dir);
    assert(!res.ok, "stale baseline entry must fail");
    assert(
      res.errors.some((e) => e.includes("shrink the baseline")),
      `expected shrink-baseline prompt, got: ${res.errors.join("; ")}`,
    );

    // Restore sample.ts to match baseline
    writeFileSync(
      sampleFn,
      "export async function legacy(ctx: any) { return ctx.db.query('t').withIndex('i').collect(); }\n",
    );

    // 5. New unannotated cron fails
    writeFileSync(
      cronFile,
      [
        'crons.interval("existing sweep", { hours: 1 }, internal.sweep, {});',
        'crons.hourly("runaway digest", { minuteUTC: 0 }, internal.digest, {});',
      ].join("\n"),
    );
    res = checkRepo(dir);
    assert(!res.ok, "new unannotated cron must fail");
    assert(
      res.errors.some((e) => e.includes("runaway digest")),
      `expected runaway digest error, got: ${res.errors.join("; ")}`,
    );

    // 6. New cron WITH // bounded-read: annotation passes
    writeFileSync(
      cronFile,
      [
        'crons.interval("existing sweep", { hours: 1 }, internal.sweep, {});',
        "// bounded-read: deletes at most 200 expired rows via withIndex + take(200)",
        'crons.hourly("bounded sweep", { minuteUTC: 0 }, internal.sweep2, {});',
      ].join("\n"),
    );
    res = checkRepo(dir);
    assert(res.ok, `annotated cron should pass, got: ${res.errors.join("; ")}`);

    console.log("check-unbounded-queries self-test: PASS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = new Set(process.argv.slice(2));
  if (args.has("--self-test")) {
    runSelfTest();
  } else if (args.has("--write")) {
    writeBaseline(ROOT, { allowInit: args.has("--init") });
  } else {
    const res = checkRepo(ROOT);
    if (!res.ok) {
      console.error("Unbounded Convex query guard failed:");
      for (const err of res.errors) console.error("  - " + err);
      process.exit(1);
    }
    console.log("check-unbounded-queries: PASS");
  }
}
