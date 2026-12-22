#!/usr/bin/env node
/**
 * Is the web app's first load over its budget? App code split (SUPA-224), S6.
 *
 * "First load" is every script `index.html` loads up front: its `<script src>`
 * tags and any `<link rel="modulepreload">` or `<link rel="preload" as="script">`.
 * With Expo's web export that is the runtime, `__common` and the entry. Each
 * file is gzipped at level 9 and the sizes are added up. Lazy chunks fetched
 * later (the folder and note views, Settings, admin) don't count: that is the
 * point of the split.
 *
 *   node scripts/web-first-load-budget.mjs <export dir> [budget bytes]
 *
 * In Actions the report is also added to the job summary (`GITHUB_STEP_SUMMARY`).
 *
 * The budget is the measured flag-on first load plus room for small changes,
 * so a change that pulls a lazy view back into the entry, or puts a shared
 * module into `__common` (#999's finding), goes red. Lower it as cuts land.
 * The project's target is under 700 KB gzipped (projects/app-code-split brief).
 *
 * It also refuses a first load that never starts the app. Metro ends the entry
 * with run statements (`__r(id)`); a first load with none defines every module
 * and runs none, so the page stays blank (#1127's first vendor split moved the
 * entry module into `__vendor.js` and the preview drew nothing).
 *
 * Measured at main 24363f4b (#999), flag on, local `expo export --platform web`, `gzip -9`:
 * 1,950,844 bytes gzipped (entry 1,947,502, `__common` 1,458, runtime ~1,800).
 */
import { appendFileSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Bytes, gzipped. 1,950,844 measured, plus about 5% for small changes. */
export const FIRST_LOAD_BUDGET = 2_050_000;

/** The project's target, printed beside the budget so the gap stays visible. */
export const FIRST_LOAD_TARGET = 700_000;

/** Every script path `index.html` loads before anything else runs. Same-origin only. */
export function firstLoadScripts(html) {
  const paths = [];
  const add = (url) => {
    if (!url || /^(?:[a-z]+:)?\/\//i.test(url) || url.startsWith("data:")) return;
    const path = url.split(/[?#]/, 1)[0];
    if (!paths.includes(path)) paths.push(path);
  };
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) add(attr(tag, "src"));
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    const as = (attr(tag, "as") ?? "").toLowerCase();
    if (rel === "modulepreload" || (rel === "preload" && as === "script")) add(attr(tag, "href"));
  }
  return paths;
}

function attr(tag, name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/** A Metro run statement, such as `__r(0);`, which starts a module. */
const RUN_STATEMENT = /(?:^|[^\w$.])__r\(\d+\)/;

/** Sizes of each first-load script in `dir`, raw and gzipped. */
export function measure(dir) {
  const root = normalize(dir);
  const html = readFileSync(join(root, "index.html"), "utf8");
  const files = firstLoadScripts(html).map((path) => {
    const file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) throw new Error(`${path} is outside the export`);
    const bytes = readFileSync(file);
    return { path, raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length, runs: RUN_STATEMENT.test(bytes.toString("utf8")) };
  });
  if (files.length === 0) throw new Error("index.html loads no scripts; is this an Expo web export?");
  return {
    files,
    gzip: files.reduce((sum, f) => sum + f.gzip, 0),
    raw: files.reduce((sum, f) => sum + f.raw, 0),
    starts: files.some((f) => f.runs),
  };
}

/** The report, and whether it passes. */
export function judge(result, budget = FIRST_LOAD_BUDGET) {
  const lines = ["File,Raw bytes,Gzip bytes", ...result.files.map((f) => `${f.path},${f.raw},${f.gzip}`)];
  lines.push(`Total,${result.raw},${result.gzip}`);
  if (result.starts === false) {
    lines.push(
      "Never starts: no first-load script has a Metro run statement (__r(id)), so the page would define every " +
        "module and stay blank. Check that the entry module and the modules run before it stay in the entry chunk " +
        "(patches/@expo__metro-config.patch).",
    );
    return { ok: false, report: lines.join("\n") };
  }
  const ok = result.gzip <= budget;
  lines.push(
    ok
      ? `OK: first load is ${result.gzip} bytes gzipped, within the ${budget} budget (target ${FIRST_LOAD_TARGET}).`
      : `Over budget: first load is ${result.gzip} bytes gzipped, ${result.gzip - budget} over the ${budget} budget. ` +
          "Something the first screen doesn't need is back in the entry or in __common. Load it with lazyView, " +
          "and keep lazy chunks disjoint (apps/mobile/features/app/lazyView.tsx, projects/app-code-split).",
  );
  return { ok, report: lines.join("\n") };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const [dir, raw] = process.argv.slice(2);
  if (!dir) {
    console.error("usage: node scripts/web-first-load-budget.mjs <export dir> [budget bytes]");
    process.exit(2);
  }
  const budget = raw === undefined ? FIRST_LOAD_BUDGET : Number(raw);
  if (!Number.isInteger(budget) || budget <= 0) {
    console.error(`budget must be a positive whole number of bytes, got ${raw}`);
    process.exit(2);
  }
  const { ok, report } = judge(measure(dir), budget);
  console.log(report);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `## Web first load (code split on)\n\n\`\`\`csv\n${report}\n\`\`\`\n`);
  process.exit(ok ? 0 : 1);
}
