#!/usr/bin/env node
/**
 * Every pull request names the project it serves (Dev, 2026-12-07; `@supa` `projects/stable-project-ids`):
 *
 *   Project: SUPA-12                 one project, by its stable id (docs/decisions/app-and-console/project-ids.md)
 *   Project: SUPA-12, SUPA-40        more than one
 *   Project: none (why, 10+ chars)   no project; say why, in brackets or after a dash or colon
 *
 * Format only: CI cannot read the workspace, so an id that names no project is caught by the hourly GitHub sync,
 * not here. Read from the description the way `pr-follows.mjs` reads its line (TEX_PR_BODY); locally, with no
 * description yet, it passes, as `pr-follows.mjs` does.
 *
 *   TEX_PR_BODY=... node scripts/pr-project.mjs
 *   PR_BODY=... node scripts/pr-project.mjs --labels   # on main: the labels the merged pull request keeps, a line each
 *   node scripts/pr-project.mjs --self-test
 */

export const PROJECT_LINE = "Project:";

/** A project id as people write it: a capital label, a dash and a number (`SUPA-12`, `OLD-NAME-7`). */
export const PROJECT_ID = /^[A-Z][A-Z0-9-]{0,63}-\d{1,9}$/;

/** The shortest reason a `none` takes, so "none" alone or "none (n/a)" is not one. */
export const MIN_REASON = 10;

/** The line's verdict: `{ kind: "ids", ids }`, `{ kind: "none", reason }`, or `{ problem }`. */
export function readProject(body) {
  const line = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/^\*\*(Project:)\*\*/i, "$1"))
    .find((text) => text.toLowerCase().startsWith(PROJECT_LINE.toLowerCase()));
  if (line === undefined) return { problem: "missing" };
  const rest = line.slice(PROJECT_LINE.length).trim().replace(/`/g, "");
  const none = /^none\b\s*(.*)$/i.exec(rest);
  if (none) {
    const reason = none[1].replace(/^[\s(:,.;—–-]+|[\s)]+$/g, "").trim();
    if (reason.length < MIN_REASON) return { problem: `"${line}" says none but gives no reason of ${MIN_REASON}+ characters` };
    return { kind: "none", reason };
  }
  const ids = rest.split(/[\s,]+/).filter(Boolean);
  if (ids.length === 0) return { problem: `"${line}" names no project` };
  const bad = ids.filter((id) => !PROJECT_ID.test(id));
  if (bad.length > 0) return { problem: `"${line}": ${bad.map((id) => `"${id}"`).join(", ")} is not a project id like SUPA-12` };
  return { kind: "ids", ids };
}

/** The label a merged pull request carries, read by the GitHub data source as its `project` column. */
export const LABEL_PREFIX = "project:";

/** The labels for a description: one `project:<id>` per id, `project:none`, or `project:unstated` (at most 10). */
export function labelsFor(body) {
  const read = readProject(body);
  if (read.kind === "ids") return [...new Set(read.ids)].slice(0, 10).map((id) => `${LABEL_PREFIX}${id}`);
  return [`${LABEL_PREFIX}${read.kind === "none" ? "none" : "unstated"}`];
}

function selfTest() {
  const cases = [
    ["one id", readProject("Why\n\nProject: SUPA-12\n").ids?.join() === "SUPA-12"],
    ["several ids", readProject("Project: SUPA-12, SUPA-40").ids?.join() === "SUPA-12,SUPA-40"],
    ["an old prefix", readProject("Project: OLD-NAME-7").kind === "ids"],
    ["a bullet, bold and code", readProject("- **Project:** `SUPA-3`").ids?.join() === "SUPA-3"],
    ["case of the word", readProject("project: SUPA-3").kind === "ids"],
    ["none with brackets", readProject("Project: none (CI plumbing, no project)").kind === "none"],
    ["none with a dash", readProject("Project: none — a one-line CI fix").kind === "none"],
    ["missing", readProject("Follows: none").problem === "missing"],
    ["none with no reason", typeof readProject("Project: none").problem === "string"],
    ["none with a short reason", typeof readProject("Project: none (n/a)").problem === "string"],
    ["a path, not an id", typeof readProject("Project: projects/stable-project-ids").problem === "string"],
    ["lower case", typeof readProject("Project: supa-12").problem === "string"],
    ["a number alone", typeof readProject("Project: 12").problem === "string"],
    ["an empty line", typeof readProject("Project:").problem === "string"],
    ["labels for ids", labelsFor("Project: SUPA-1, SUPA-2, SUPA-1").join() === "project:SUPA-1,project:SUPA-2"],
    ["label for none", labelsFor("Project: none (CI plumbing only)").join() === "project:none"],
    ["label for a missing line", labelsFor("").join() === "project:unstated"],
  ];
  const failed = cases.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0) {
    console.error(`pr-project self-test failed: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`pr-project: self-test passed (${cases.length} cases).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) {
    selfTest();
  } else if (process.argv.includes("--labels")) {
    process.stdout.write(`${labelsFor(process.env.PR_BODY ?? "").join("\n")}\n`);
  } else {
    const body = process.env.TEX_PR_BODY ?? "";
    // A push to main has no pull request to read (no BASE_SHA), as `pr-follows.mjs` says: the line was checked on it.
    if (!process.env.BASE_SHA) {
      console.log("pr-project: not a pull request (no BASE_SHA); nothing to check.");
      process.exit(0);
    }
    if (body.trim() === "" && process.env.GITHUB_ACTIONS !== "true") {
      console.log("pr-project: no description yet; the line is checked on the pull request.");
      process.exit(0);
    }
    const read = readProject(body);
    if (read.problem) {
      console.error(`::error::This pull request names no project it serves: ${read.problem === "missing" ? `no "${PROJECT_LINE}" line` : read.problem}.`);
      console.error(
        [
          'Add one description line: "Project: SUPA-12" (the project\'s id, in its note\'s front matter as id:; fetch "SUPA-12" reads it),',
          'several as "Project: SUPA-12, SUPA-40", or "Project: none (<why, 10+ characters>)" for work no project covers.',
          "A description edit re-runs this guard.",
          "Why: PRs link back to the project they serve by an id that survives moves (docs/decisions/app-and-console/project-ids.md).",
        ].join("\n"),
      );
      process.exit(1);
    }
    console.log(`pr-project: ${read.kind === "none" ? `no project (${read.reason})` : read.ids.join(", ")}.`);
  }
}
