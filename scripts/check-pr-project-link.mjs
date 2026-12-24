#!/usr/bin/env node
/**
 * Every pull request links the @supa project it serves (Seyi, 2026-12-17: "all work needs to get tracked through
 * projects... projects are the only way all bots and everyone in the org has visibility"; projects/project-tracking-gate).
 *
 * The older `scripts/pr-project.mjs` asks for a "Project:" line but accepts "Project: none (<why>)", so untracked work
 * still merged. This check passes only when the pull request's title or body names a project:
 *
 *   SUPA-12                      a project id, any case
 *   projects/project-tracking-gate   a project path
 *
 * unless it carries a `trivial` or `hotfix` label, or was opened by dependabot[bot].
 *
 * Reads the live title, body and labels with `gh api` when it knows the pull request (a merge group names it in its
 * branch), so a label or a link added after the last push counts on the re-run. Locally, with no pull request, it reads
 * PR_TITLE, TEX_PR_BODY and PR_LABELS, and passes when there is no description to read.
 *
 *   node scripts/check-pr-project-link.mjs
 *   node scripts/check-pr-project-link.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { mergeGroupPr } from "./merge-group.mjs";

export const PROJECT_KEY = /\bSUPA-\d+\b/i;
export const PROJECT_PATH = /\bprojects\/[a-z0-9][a-z0-9-]*/i;
export const BYPASS_LABELS = Object.freeze(["trivial", "hotfix"]);

export const FIX_MESSAGE =
  "Link this pull request to its @supa project: open one with write { action: \"open_project\", args: { slug, title, priority, builder } }, " +
  "then put projects/<slug> or its SUPA-NNN id in the PR title or body (a trivial or hotfix label bypasses this).";

/** `{ ok: true, why }` or `{ ok: false }`. */
export function checkProjectLink({ title = "", body = "", labels = [], author = "" } = {}) {
  const names = labels.map((label) => String(typeof label === "string" ? label : label?.name ?? "").trim().toLowerCase());
  const bypass = BYPASS_LABELS.find((label) => names.includes(label));
  if (bypass) return { ok: true, why: `label ${bypass}` };
  if (/^dependabot(\[bot\])?$/i.test(String(author ?? "").trim())) return { ok: true, why: "opened by dependabot" };
  const words = `${title ?? ""}\n${body ?? ""}`;
  const key = PROJECT_KEY.exec(words);
  if (key) return { ok: true, why: key[0].toUpperCase() };
  const path = PROJECT_PATH.exec(words);
  if (path) return { ok: true, why: path[0] };
  return { ok: false };
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function selfTest() {
  const cases = [
    ["an id in the title", checkProjectLink({ title: "[SUPA-242] Retry reads" }).ok],
    ["a lower-case id in the body", checkProjectLink({ body: "serves supa-12" }).ok],
    ["a project path in the body", checkProjectLink({ body: "Project: projects/project-tracking-gate" }).ok],
    ["a project path in a link", checkProjectLink({ body: "https://context.lc/note/@supa/projects/row-read-failsafes/about.md" }).ok],
    ["no link fails", !checkProjectLink({ title: "Bot runner: fix", body: "Project: none (CI plumbing only)" }).ok],
    ["an empty pull request fails", !checkProjectLink({}).ok],
    ["SUPA without a number is not an id", !checkProjectLink({ body: "SUPA-abc" }).ok],
    ["a word ending in supa is not an id", !checkProjectLink({ body: " presupa-12" }).ok],
    ["trivial label passes", checkProjectLink({ labels: ["Trivial"] }).why === "label trivial"],
    ["hotfix label passes", checkProjectLink({ labels: [{ name: "hotfix" }] }).ok],
    ["another label does not pass", !checkProjectLink({ labels: ["project:none"] }).ok],
    ["dependabot passes", checkProjectLink({ author: "dependabot[bot]" }).ok],
    ["a bot named like dependabot does not", !checkProjectLink({ author: "dependabot-helper" }).ok],
  ];
  const failed = cases.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length) {
    console.error(`check-pr-project-link self-test failed: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`check-pr-project-link: self-test passed (${cases.length} cases).`);
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const pr = process.env.PR || mergeGroupPr(process.env.MERGE_GROUP_REF);
  let input;
  if (pr && process.env.GH_TOKEN) {
    const repo = process.env.GITHUB_REPOSITORY;
    try {
      const live = JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}`]));
      input = { title: live.title, body: live.body ?? "", labels: live.labels ?? [], author: live.user?.login ?? "" };
    } catch (error) {
      console.error(`::error::Could not read pull request #${pr} to check its project link: ${String(error?.message ?? error).split("\n")[0]}`);
      process.exit(1);
    }
  } else {
    if (!process.env.BASE_SHA && process.env.GITHUB_ACTIONS === "true") {
      console.log("check-pr-project-link: not a pull request; nothing to check.");
      return;
    }
    if (process.env.TEX_PR_BODY === undefined && process.env.PR_TITLE === undefined) {
      console.log("check-pr-project-link: no pull request description here; it is checked on the pull request.");
      return;
    }
    input = {
      title: process.env.PR_TITLE ?? "",
      body: process.env.TEX_PR_BODY ?? "",
      labels: (process.env.PR_LABELS ?? "").split(",").filter(Boolean),
      author: process.env.PR_AUTHOR ?? "",
    };
  }
  const verdict = checkProjectLink(input);
  if (verdict.ok) {
    console.log(`check-pr-project-link: linked (${verdict.why}).`);
    return;
  }
  console.error(`::error::${FIX_MESSAGE}`);
  process.exit(1);
}

main();
