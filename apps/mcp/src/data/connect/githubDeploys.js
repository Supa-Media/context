/**
 * Which Actions workflows of a repository release to production, and the earlier attempts of their re-run runs, so the
 * GitHub source's `workflow-runs` sheet holds every production deploy attempt of any repository, not only one named
 * workflow of ours (Seyi, 2026-12-01: generic connectors that work for every Context customer).
 *
 * A production deploy workflow is one whose name or file name says both a deploy word (deploy, release, publish, ship)
 * and a production word (prod, production): "Deploy to Production", `deploy-production.yml`, "Publish production
 * OTA", "Deploy Router (production)". "Promote to Production", "Build Web (production)", "Deploy Staging" and
 * "Production Health Check" are not. A workflow only ever called by another (`workflow_call`) has no runs of its own.
 *
 * GitHub's run list answers each run once, as its latest attempt: a deploy that failed and passed on a re-run reads as
 * one success. Each earlier attempt is read once, by its own URL, and kept as a row of its own keyed
 * `<run id>/<attempt>`, so a failed attempt is counted even when the re-run passed.
 *
 * GitHub's deployments (`deploys.csv`) are not used for this: GitHub makes one for every job that names an environment,
 * so a nightly benchmark that borrows the production environment's secrets reads as a production deploy there.
 */

import { appJson } from "./appFetch.js";
import { GITHUB_API, githubHeaders } from "./githubApp.js";

const DEPLOY_WORD = /\b(deploy|deploys|release|publish|ship)\b/i;
const PRODUCTION_WORD = /\b(prod|production)\b/i;
/** The most production deploy workflows of one repository whose runs a run reads, lowest id first. */
export const MAX_DEPLOY_WORKFLOWS = 10;
/** The most earlier attempts one repository's run reads. */
export const MAX_ATTEMPT_READS = 20;

const says = (words) => DEPLOY_WORD.test(words) && PRODUCTION_WORD.test(words);

/** Whether a workflow, by its `name` or its file's name, releases to production. */
export function isDeployWorkflow(workflow) {
  const file = String(workflow?.path ?? "")
    .split("/")
    .pop()
    .replace(/\.ya?ml$/i, "")
    .replace(/[-_.]+/g, " ");
  return says(String(workflow?.name ?? "")) || says(file);
}

/**
 * The repository's production deploy workflows: `{ok: true, workflows: [{id, name}]}`, or the failed read. A
 * repository with Actions off answers 404, which is none.
 */
export async function deployWorkflows({ fetcher, token, repo, said }) {
  const got = await appJson(fetcher, `${GITHUB_API}/repos/${repo}/actions/workflows?per_page=100`, { headers: githubHeaders(token) }, said);
  if (!got.ok) return got.status === 404 ? { ok: true, workflows: [] } : got;
  const listed = Array.isArray(got.body?.workflows) ? got.body.workflows : [];
  const workflows = listed
    .filter((workflow) => Number.isInteger(workflow?.id) && isDeployWorkflow(workflow))
    .sort((a, b) => a.id - b.id)
    .slice(0, MAX_DEPLOY_WORKFLOWS)
    .map((workflow) => ({ id: workflow.id, name: String(workflow.name ?? "").replace(/[\r\n]+/g, " ").slice(0, 120) }));
  return { ok: true, workflows };
}

/** The row id of attempt `attempt` of run `id`, when it is not the run's latest. */
export const attemptId = (id, attempt) => `${id}/${attempt}`;

/**
 * Rows for the earlier attempts of the deploy runs in `rows` (each a `workflow-runs` row with `attempt` above 1 and
 * `deploy` "yes"), skipping every id in `have`: `{ok: true, rows}` or the failed read. `rowOf(run)` makes a row from
 * GitHub's answer. An attempt GitHub no longer has (404) is skipped.
 */
export async function earlierAttempts({ fetcher, token, repo, rows, have, rowOf, said }) {
  const wanted = [];
  for (const row of rows) {
    const latest = Number(row.attempt);
    if (row.deploy !== "yes" || !Number.isInteger(latest) || latest < 2) continue;
    for (let attempt = 1; attempt < latest; attempt += 1) if (!have.has(attemptId(row.id, attempt))) wanted.push({ id: row.id, attempt });
  }
  const out = [];
  for (const { id, attempt } of wanted.slice(0, MAX_ATTEMPT_READS)) {
    const got = await appJson(fetcher, `${GITHUB_API}/repos/${repo}/actions/runs/${encodeURIComponent(id)}/attempts/${attempt}`, { headers: githubHeaders(token) }, said);
    if (!got.ok) {
      if (got.status === 404) continue;
      return got;
    }
    // An attempt still running has no conclusion yet; a later run reads it once it has one.
    if (got.body?.status !== "completed") continue;
    const row = rowOf(got.body);
    if (row !== null) out.push({ ...row, id: attemptId(id, attempt), attempt: String(attempt) });
  }
  return { ok: true, rows: out };
}
