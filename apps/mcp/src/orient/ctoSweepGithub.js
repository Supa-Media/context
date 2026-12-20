/**
 * The CTO sweep's GitHub reader (SUPA-266 item 3). One read-only installation token from the bots' App
 * (`botRunner/github.js`, no new secret; Linus, 2026-12-20 9:05 PM PT), then three bounded reads for the repository:
 * the latest completed run on `main`, failed deploy runs, and open pull requests with their combined check state.
 * Returns the `main`, `deploys` and `prs` parts of a `planCtoSweep` snapshot. Any GitHub failure returns `null` so the
 * sweep skips rather than mailing a guess.
 */
import { GITHUB_API, appJwt, githubHeaders } from "../data/connect/githubApp.js";
import { botGithubAppOf } from "../botRunner/github.js";

export const SWEEP_GITHUB_PERMISSIONS = Object.freeze({ actions: "read", checks: "read", pull_requests: "read", statuses: "read", metadata: "read" });
const MAX_PRS = 30;

export async function readGithubSnapshot(env, { repo = "Supa-Media/context", deployWorkflow = /deploy/i, ownerOf = () => "role:pos-3", fetcher = fetch, nowMs = Date.now() } = {}) {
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
    const runs = (await get("/actions/runs?branch=main&status=completed&per_page=30"))?.workflow_runs ?? [];
    const latest = runs[0];
    const main = latest ? { state: latest.conclusion === "failure" ? "red" : "green", sha: latest.head_sha, run: latest.html_url } : undefined;
    const deploys = runs.filter((run) => run.conclusion === "failure" && deployWorkflow.test(String(run.name ?? ""))).slice(0, 5).map((run) => ({ environment: String(run.name), run: run.html_url, owner: ownerOf(run) }));
    const pulls = await get(`/pulls?state=open&per_page=${MAX_PRS}`);
    const prs = [];
    for (const pull of Array.isArray(pulls) ? pulls.slice(0, MAX_PRS) : []) {
      if (pull.draft) continue;
      const checks = (await get(`/commits/${pull.head.sha}/check-runs?per_page=100`))?.check_runs ?? [];
      const done = checks.length > 0 && checks.every((check) => check.status === "completed");
      const green = done && checks.every((check) => ["success", "skipped", "neutral"].includes(check.conclusion));
      prs.push({ repo, number: pull.number, author: pull.user?.login, green, mergeable: pull.mergeable_state !== "dirty", title: String(pull.title ?? "") });
    }
    return { main, deploys, prs };
  } catch {
    return null;
  }
}
