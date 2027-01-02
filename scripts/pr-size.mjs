#!/usr/bin/env node
/**
 * Which lane a pull request is in: small, medium or large (Seyi, 2026-12-23: a one-week trial, Dec 24 to Dec 30, 2026;
 * docs/decisions/repository-and-review.md, "Small, medium and large lanes"; `@supa` SUPA-340).
 *
 *   Size: S            trips nothing on the risk list: no brief
 *   Size: M (7)        trips only item 7 (big) or 8 (no test): a half-page brief and one approval of it
 *   Size: L (2, 7)     trips any of items 1 to 6: the brief rules that already applied
 *
 * The lane is worked out from the files and lines the pull request changes, never from an opinion. The paths behind
 * items 2 to 6 are in `scripts/pr-size-paths.json`; item 1 is `isUiPath` in `pr-ui-guide.mjs`.
 *
 * Fails only when the description names a faster lane than the change is in. A slower lane
 * always passes, and so does a missing line (it prints the lane), so no pull request already open turns red. Only
 * Seyi or Sayo can move a change to a faster lane: "Size: S (Sayo, <link to their words>)". After the `ends` date in
 * the JSON file the check does nothing.
 *
 *   BASE_SHA=... TEX_PR_BODY=... node scripts/pr-size.mjs
 *   node scripts/pr-size.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { isUiPath } from "./pr-ui-guide.mjs";

export const SIZE_LINE = "Size:";
const RANK = { S: 0, M: 1, L: 2 };
const LIST = JSON.parse(readFileSync(new URL("./pr-size-paths.json", import.meta.url), "utf8"));

const OTHER_WHY = {
  1: "people see it: it changes a screen",
  7: `it is big: more than ${LIST.maxLines} changed lines outside tests`,
  8: "it has no proof: code changed and no test did",
};
const whyOf = (item) => LIST.items[item]?.why ?? OTHER_WHY[item];

const TEST = /(^|\/)(__tests__|__mocks__|tests?|e2e|fixtures?)\/|\.(test|spec|stories|cases|self-test)\.[cm]?[jt]sx?$/;
const CODE = /\.([cm]?[jt]sx?|py|sh|css|sql|swift|kt)$/;
const matches = (patterns, path) => patterns.some((pattern) => new RegExp(pattern, "i").test(path));

/** The risk-list items a change trips, in order. `files` is `[{ path, lines, text }]`, `text` its changed lines. */
export function trippedItems(files) {
  const tripped = new Set();
  const real = files.filter(({ path }) => !TEST.test(path));
  for (const { path, text = "" } of real) {
    if (isUiPath(path)) tripped.add(1);
    for (const [item, { paths, lines, linesIn }] of Object.entries(LIST.items)) {
      if (matches(paths, path)) tripped.add(Number(item));
      else if (lines && new RegExp(linesIn).test(path) && new RegExp(lines).test(text)) tripped.add(Number(item));
    }
  }
  const counted = real.filter(({ path }) => !matches(LIST.neverCounted, path));
  if (counted.reduce((sum, { lines = 0 }) => sum + lines, 0) > LIST.maxLines) tripped.add(7);
  if (real.some(({ path }) => CODE.test(path)) && !files.some(({ path }) => TEST.test(path))) tripped.add(8);
  return [...tripped].sort((a, b) => a - b);
}

/** The lane those items put a change in. */
export function laneOf(items) {
  if (items.some((item) => item <= 6)) return "L";
  return items.length > 0 ? "M" : "S";
}

/**
 * The description's line, `{ size, movedBy }`, or null when there is none. A "Size:" line that names no lane
 * ("Size: 310 kB, was 340 kB") is about something else, so it counts as none.
 */
export function readSize(body) {
  const read = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => /^size:\s*(small|medium|large|[sml])\b(.*)$/i.exec(text.trim().replace(/^[-*]\s+/, "").replace(/[*`]/g, "")))
    .find(Boolean);
  if (!read) return null;
  const moved = /\b(seyi|sayo)\b.*https:\/\/\S+/i.exec(read[2]);
  return { size: read[1][0].toUpperCase(), movedBy: moved ? moved[1] : null };
}

/** What is wrong with this description for this change, or "" when it passes. */
export function sizeProblem(body, items) {
  const said = readSize(body);
  if (said === null) return "";
  const lane = laneOf(items);
  if (RANK[said.size] >= RANK[lane] || said.movedBy) return "";
  return `the description says Size: ${said.size}, but this change is an ${lane}`;
}

/** Whether the trial is still on, by the date in New York. */
export function trialOn(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now) <= LIST.ends;
}

/** The files changed since `base`. A renamed file counts at both paths, so moving a guarded file still trips. */
function changedSince(base) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const files = git("diff", "--numstat", "--no-renames", "-z", base, "HEAD")
    .split("\0")
    .filter(Boolean)
    .map((row) => {
      const [added, deleted, path] = row.split("\t");
      return { path, lines: (Number(added) || 0) + (Number(deleted) || 0), text: "" };
    });
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const part of git("diff", "--no-renames", "--no-color", "--no-ext-diff", "-U0", base, "HEAD").split(/^diff --git /m)) {
    const path = /^(?:\+\+\+ b|--- a)\/(.+?)\t?$/m.exec(part)?.[1];
    const file = byPath.get(path);
    if (file) file.text = part.split("\n").filter((line) => /^[+-](?![+-]{2} )/.test(line)).join("\n");
  }
  return files;
}

function selfTest() {
  const of = (...paths) => trippedItems(paths.map((path) => ({ path, lines: 10 })));
  const helper = "apps/mcp/src/search/rank.js";
  const test = "apps/mcp/test/rank.test.mjs";
  const cases = [
    ["a tested helper is an S", laneOf(of(helper, test)) === "S"],
    ["a doc outside the decisions is an S", laneOf(of("docs/staging.md")) === "S"],
    ["the same helper with no test is an M", laneOf(of(helper)) === "M" && of(helper).join() === "8"],
    ["301 lines is an M", trippedItems([{ path: helper, lines: 301 }, { path: test, lines: 1 }]).join() === "7"],
    ["300 lines is an S", trippedItems([{ path: helper, lines: 300 }, { path: test, lines: 1 }]).length === 0],
    ["test lines never count", trippedItems([{ path: helper, lines: 5 }, { path: test, lines: 900 }]).length === 0],
    ["a screen trips 1", of("apps/mobile/features/projects/ProjectRow.tsx", test).includes(1)],
    ["sign-in trips 2", of("apps/mcp/src/oauth.js", test).includes(2)],
    ["who can see what trips 2", of("apps/mcp/src/privacy/engine.js", test).includes(2)],
    ...["grepHere", "listing", "manifest", "serve", "serveComments"].map((name) => [
      `${name}.js, which applies who can see a note, trips 2`,
      of(`apps/mcp/src/workspaceStore/${name}.js`, test).join() === "2",
    ]),
    ["the file that starts bot runs trips 2", of("infra/bot-runner/src/runner.js", test).includes(2)],
    ["whose bot a card is trips 2", of("apps/mcp/src/botRunner/cards.js", test).includes(2)],
    ["a workflow trips 2", of(".github/workflows/ci.yml").includes(2)],
    ["the control plane trips 2", of("apps/convex/functions/grants.ts", test).includes(2)],
    ...[
      "asks/personWake", "chatRules", "commentReach", "mailRows/live", "moveWrites", "parsedRules",
      "setupRules", "shareCarry", "shareEye", "shareLinkOpens", "shareLinks", "shareTokens", "treeHead", "treeSockets", "treeWrites",
    ].map((name) => [
      `${name}.js, which decides or changes who can see something, trips 2`,
      of(`apps/mcp/src/workspaceStore/${name}.js`, test).join() === "2",
    ]),
    ...["http/shareLinks", "workspaceStore/accessTopics"].map((name) => [
      `${name}.js, which answers a share link and lets its owner change one, trips 2`,
      of(`apps/mcp/src/${name}.js`, test).join() === "2",
    ]),
    ...["call", "operations", "tools"].map((name) => [
      `${name}.js, which decides what ChatGPT may do and which secrets it may ask for, trips 2`,
      of(`apps/mcp/src/mcp/chatgpt/${name}.js`, test).join() === "2",
    ]),
    ["ChatGPT's wording alone is an S", laneOf(of("apps/mcp/src/mcp/chatgpt/names.js", test)) === "S"],
    ...[
      "apps/mobile/features/console/collaboration/durable.ts", "apps/mobile/features/console/collaboration/transport.ts",
      "apps/mobile/features/console/presence/sharedDoc.ts", "apps/mcp/src/live/noteWriteRoute.js",
      "apps/mcp/src/live/collaborationHttp.js", "apps/mcp/src/live/collaborationInObject.js", "apps/mcp/src/live/collaborationRoute.js",
      "apps/mcp/src/tools/notes/replaceInObject.js", "apps/mcp/src/workspaceStore/collabRead.js",
      "apps/mcp/src/workspaceStore/collabReplace.js", "apps/mcp/src/workspaceStore/linkSave.js",
    ].map((path) => [`${path}, part of saving or merging shared text, trips 3`, of(path, test).join() === "3"]),
    ["a schema trips 3", of("apps/convex/schema.ts", test).includes(3)],
    ["a new table trips 3", trippedItems([{ path: helper, lines: 2, text: "+  sql.exec(`CREATE TABLE x (id)`)" }, { path: test, lines: 1 }]).join() === "3"],
    ["a dependency trips 4", of("pnpm-lock.yaml").includes(4)],
    ["a flag trips 5, not 6", of("packages/shared/src/texShared/flags.cjs", test).join() === "5"],
    ["a decision note trips 5", laneOf(of("docs/decisions/search.md")) === "L"],
    ["a tool's arguments trip 5", of("apps/mcp/src/tools/schemas/notes.js", test).includes(5)],
    ["the risk list itself trips 5", of("scripts/pr-size-paths.json").includes(5)],
    ["a Tex action trips 6", of("apps/mcp/src/tools/texTurn.js", test).includes(6)],
    ["no line passes", sizeProblem("Follows: none", [2]) === ""],
    ["a faster lane fails", sizeProblem("Size: S", [2]).includes("is an L") && sizeProblem("Size: M", [2]) !== "" && sizeProblem("Size: S", [8]) !== ""],
    ["a slower lane passes", sizeProblem("Size: L", []) === "" && sizeProblem("- **Size:** `M`", []) === ""],
    ["the right lane with its items passes", sizeProblem("Size: L (2, 7)", [2, 7]) === ""],
    ["Seyi or Sayo can move it, with a link", sizeProblem("Size: S (Sayo, https://context.lc/x)", [1]) === ""],
    ["a name with no link moves nothing", sizeProblem("Size: S (Sayo said so)", [1]) !== ""],
    ["another name moves nothing", sizeProblem("Size: S (Torvalds, https://context.lc/x)", [1]) !== ""],
    ["a line about some other size is not a lane", readSize("Size: 310 kB, was 340 kB") === null && sizeProblem("Size: 310 kB\nSize: S", [2]) !== ""],
    ["the trial covers its last evening in New York", trialOn(new Date("2026-12-31T04:59:00Z"))],
    ["the trial is over the next day", !trialOn(new Date("2026-12-31T05:01:00Z"))],
  ];
  const failed = cases.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0) {
    console.error(`pr-size self-test failed: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`pr-size: self-test passed (${cases.length} cases).`);
}

function main() {
  const { BASE_SHA, TEX_PR_BODY = "" } = process.env;
  if (!BASE_SHA) return console.log("pr-size: not a pull request (no BASE_SHA); nothing to check.");
  if (!trialOn()) return console.log(`pr-size: the trial ended on ${LIST.ends}; nothing to check.`);
  const items = trippedItems(changedSince(BASE_SHA));
  const lane = laneOf(items);
  const reasons = items.map((item) => `  ${item}. ${whyOf(item)}`);
  const problem = sizeProblem(TEX_PR_BODY, items);
  if (!problem) {
    const line = items.length > 0 ? `Size: ${lane} (${items.join(", ")})` : `Size: ${lane}`;
    return console.log([`pr-size: this change is an ${lane}. Its description line: "${line}"`, ...reasons].join("\n"));
  }
  console.error(`::error::${problem}.`);
  console.error(
    [
      ...reasons,
      `Write "Size: ${lane}" and follow that lane, or make the change smaller. A description edit re-runs this guard.`,
      'Only Seyi or Sayo can move a change to a faster lane: "Size: S (Sayo, <link to their words>)".',
      "The lanes: docs/decisions/repository-and-review.md, Small, medium and large lanes.",
    ].join("\n"),
  );
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
