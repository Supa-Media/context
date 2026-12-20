/**
 * The CTO sweep's GitHub reader (SUPA-266 item 3). One read-only installation token from the bots' App
 * (`botRunner/github.js`, no new secret; Linus, 2026-12-20 9:05 PM PT), then three bounded reads for the repository:
 * the latest completed run on `main`, failed deploy runs, and open pull requests with their combined check state.
 * Returns the `main`, `deploys` and `prs` parts of a `planCtoSweep` snapshot, without owners: `ctoSweepRun.js` routes them
 * by the chart (a PR by its branch prefix, `workhorse/…`). Any GitHub failure returns `null` so the
 * sweep skips rather than mailing a guess.
 */
import { GITHUB_API, appJwt, githubHeaders } from "../data/connect/githubApp.js";
import { botGithubAppOf } from "../botRunner/github.js";

export const SWEEP_GITHUB_PERMISSIONS = Object.freeze({ actions: "read", checks: "read", pull_requests: "read", statuses: "read", metadata: "read" });
const MAX_PRS = 30;

export async function readGithubSnapshot(env, { repo = "Supa-Media/context", ciWorkflow = "CI", deployWorkflow = /deploy/i, fetcher = fetch, nowMs = Date.now() } = {}) {
  const app = botGithubAppOf(env);
  if (app === null || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  try {
    const jwt = await appJwt(app, nowMs);
    const minted = await fetcher(`${GITHUB_API}/app/installations/${app.installation}/access_tokens`, {
      method: "POST",
      headers: { ...githubHeaders(jwt), "content-type": "application/json", "user-agent": "context-cto-sweep" },
      body: JSON.stringify({ permissions: SWEEP_GITHUB_PERMISSIONS, repositories: [repo.split("/")[1]] }),
    });
    if (minted.status !== 201) return null;
    const token = (await minted.json())?.token;
    if (typeof token !== "string" || !token) return null;
    const get = async (path) => {
      const response = await fetcher(`${GITHUB_API}/repos/${repo}${path}`, { headers: { ...githubHeaders(token), "user-agent": "context-cto-sweep" } });
      if (!response.ok) throw new Error(`github_${response.status}`);
      return response.json();
    };
    const runs = (await get("/actions/runs?branch=main&status=completed&per_page=50"))?.workflow_runs ?? [];
    // Newest first: each workflow's latest completed run on main is its state now. A failure a later run of the same
    // workflow already fixed is not a finding.
    const latestOf = new Map();
    for (const run of runs) if (!latestOf.has(run.name)) latestOf.set(run.name, run);
    const ci = latestOf.get(ciWorkflow);
    const main = ci ? { state: ci.conclusion === "failure" ? "red" : "green", sha: ci.head_sha, run: ci.html_url } : undefined;
    const deploys = [...latestOf.values()].filter((run) => run.conclusion === "failure" && deployWorkflow.test(String(run.name ?? ""))).slice(0, 5).map((run) => ({ environment: String(run.name), run: run.html_url }));
    const pulls = await get(`/pulls?state=open&per_page=${MAX_PRS}`);
    const prs = [];
    for (const pull of Array.isArray(pulls) ? pulls.slice(0, MAX_PRS) : []) {
      if (pull.draft) continue;
      const checks = (await get(`/commits/${pull.head.sha}/check-runs?per_page=100`))?.check_runs ?? [];
      const done = checks.length > 0 && checks.every((check) => check.status === "completed");
      const green = done && checks.every((check) => ["success", "skipped", "neutral"].includes(check.conclusion));
      const updatedAt = Date.parse(pull.updated_at ?? "");
      prs.push({ repo, number: pull.number, branch: String(pull.head?.ref ?? ""), green, mergeable: pull.mergeable_state !== "dirty", title: String(pull.title ?? ""), ...(Number.isFinite(updatedAt) ? { updatedAt } : {}) });
    }
    return { main, deploys, prs };
  } catch {
    return null;
  }
}
