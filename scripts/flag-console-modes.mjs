/**
 * The console mode of each flag SUPA-369 is about to launch or remove: `off`, `people`, `everyone`, or `no row`.
 * A launch deletes the console's switch, so a flag held back by a row must be found before its pull request merges.
 *
 * One read, `convex data featureFlags` (an existing table; nothing is added to Convex, nothing is written). The rows
 * also name who changed each flag and when: those stay in this process, and only the id and mode are printed. THIS
 * REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG, so nothing else may be added to the output.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/flag-console-modes.mjs
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The flags asked about, by name. A flag deleted from the code stays here: its row, if any, is still reported. */
export const FLAG_IDS = Object.freeze([
  // Due December 30 by the first date change (context#1670).
  "mail.in-notes",
  "notes.app-visibility-in-objects",
  "shares.shared-with-me-in-objects",
  "files.share-cards-in-objects",
  "shares.granted-in-objects",
  "shares.tokens-in-objects",
  "tex.invite-confirm",
  "tex.mail-arrived",
  "pages.context-style",
  "onboarding.text-tex",
  "urls.clean-urls",
  // Expiring December 28 to 30.
  "mcp.mail-footer-markdown",
  "mcp.waiting-prefetch",
  "app.instant-pages",
  "tex.group-rule-a",
  "mcp.review-sheet-once",
  "mcp.review-candidates-only",
  "mcp.authority-markdown-reads",
  "mcp.orient-narrow-listing",
  "mail.agent-mail-app",
  "app.browser-copy",
  "runner.helper-classes",
  "runner.session-diagnostics",
  "files.privacy-from-object",
  "mcp.fetch-one-hop",
  "mcp.check-sweep-behind",
  "mcp.orient-batched-reads",
]);

const MODES = new Set(["off", "people", "everyone"]);

// Convex refuses a page over 32,000 items and the CLI asks for --limit + 1 (reserved-names-occupancy.yml), so a
// read that returns LIMIT rows may be cut short, and a row it missed would read as "no row".
export const LIMIT = 31999;

/** Each asked id's mode. Throws rather than guess: a wrong "no row" would let a held-back flag launch. */
export function modesOf(rows, ids = FLAG_IDS) {
  return ids.map((id) => {
    const found = rows.filter((row) => row.flagId === id);
    if (found.length === 0) return { id, mode: "no row" };
    if (found.length > 1) throw new Error(`${id} has more than one row`);
    if (!MODES.has(found[0].mode)) throw new Error(`${id} has a mode this script does not know`);
    return { id, mode: found[0].mode };
  });
}

export function table(modes) {
  return ["| flag | console mode |", "| --- | --- |", ...modes.map(({ id, mode }) => `| ${id} | ${mode} |`)].join("\n");
}

function npx(args) {
  // stderr is never printed: the CLI may quote rows or the deployment there.
  return execFileSync("npx", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).toString();
}

/** One output line as a flag row, or null when it is anything else. */
function flagRow(line) {
  try {
    const row = JSON.parse(line);
    return typeof row?.flagId === "string" && MODES.has(row.mode) ? row : null;
  } catch {
    // A parse error's message would quote the line, so it is dropped.
    return null;
  }
}

/**
 * The table's rows. Anything but flag rows fails: the CLI exits 0 with empty output when it finds no documents, and
 * output read as "no rows match" would report "no row" for every flag, which lets a flag launch.
 */
export function readRows(run = npx) {
  let out;
  try {
    out = run(["convex", "data", "featureFlags", "--limit", String(LIMIT), "--format", "jsonLines"]);
  } catch {
    throw new Error("reading featureFlags failed");
  }
  const lines = out.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error("featureFlags returned no rows");
  const rows = lines.map(flagRow);
  if (rows.includes(null)) throw new Error("featureFlags returned a line that is not a flag row");
  if (rows.length >= LIMIT) throw new Error("featureFlags holds more rows than one read returns");
  return rows;
}

function main(env) {
  if (!env.CONVEX_DEPLOY_KEY) throw new Error("CONVEX_DEPLOY_KEY is not set");
  const out = `### Console mode of each flag\n\n${table(modesOf(readRows()))}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.env);
  } catch (error) {
    console.error(`flag-console-modes: ${error.message}`);
    process.exitCode = 1;
  }
}
