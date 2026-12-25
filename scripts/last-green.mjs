#!/usr/bin/env node
/**
 * The commit of a workflow's newest green run on main, for the one workflow
 * that is narrowed there (browser.yml).
 *
 * That run diffs main against this commit, not against the last push. On
 * 2026-12-24 app tests failed on one commit, the next commit touched none of
 * those files, skipped them and went green, and a deploy would have trusted it.
 * A green run either ran the tests on its tree, or found nothing they watch
 * changed since an earlier green one, so everything changed since it is
 * unproven and is what must be looked at.
 *
 * Prints nothing when GitHub cannot say; the scope then runs everything.
 *
 *   node scripts/last-green.mjs browser.yml
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export async function lastGreen(env, workflow, request = fetch) {
  const url = new URL(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/${workflow}/runs`);
  url.search = new URLSearchParams({ branch: "main", event: "push", status: "success", per_page: "5" }).toString();
  const response = await request(url, { headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}`);
  const { workflow_runs: runs } = await response.json();
  const run = (runs ?? []).find((each) => each.conclusion === "success" && each.event === "push" && each.head_branch === "main");
  return /^[0-9a-f]{40}$/.test(run?.head_sha ?? "") ? run.head_sha : "";
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    console.log(await lastGreen(process.env, process.argv[2]));
  } catch (error) {
    console.error(`No last green run (${error.message}): everything runs.`);
    console.log("");
  }
}
