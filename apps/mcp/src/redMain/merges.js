/**
 * Which pull request each suspect came from, and which bot's branch it was: read from GitHub by the gateway itself, so
 * the caller never names a bot. It uses the bots' own GitHub App with a token that can only read, and only this
 * repository, asked for as the workspace the hourly usage run named (`workspaceId`), which has to be one the App is for
 * (`botGithubFor`). Anything it can't read is nobody's (`position: null`), which goes to the DevOps lead.
 */

import { githubSecrets } from "../botRunner/github.js";
import { REPOSITORY } from "../search/testSet/oidc.js";
import { positionOfBranch } from "./notice.js";

const READ = Object.freeze({ metadata: "read", contents: "read", pull_requests: "read" });
const TIMEOUT_MS = 10_000;

/** `[{sha, pr, position}]`, one for each commit. A drill's commit is on a branch, so its pull request isn't merged. */
export async function mergesOf(env, shas, { workspaceId, drill = false, fetcher = fetch } = {}) {
  const none = (sha) => ({ sha, pr: null, position: null });
  if (shas.length === 0) return [];
  const auth = (await githubSecrets(env, { workspaceId, repos: [REPOSITORY], exact: true, permissions: READ, fetcher })).find((secret) => secret.host === "api.github.com")?.value;
  if (!auth) return shas.map(none);
  return await Promise.all(
    shas.map(async (sha) => {
      try {
        const response = await fetcher(`https://api.github.com/repos/${REPOSITORY}/commits/${sha}/pulls`, {
          headers: { authorization: auth, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "context-red-main" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) return none(sha);
        const pulls = await response.json();
        const ours = (Array.isArray(pulls) ? pulls : []).filter((pull) => Number.isSafeInteger(pull?.number) && pull.head?.repo?.full_name === REPOSITORY);
        const pull = ours.find((each) => (drill ? each.head.sha === sha : typeof each.merged_at === "string" && each.merge_commit_sha === sha && each.base?.ref === "main"));
        return pull ? { sha, pr: pull.number, position: positionOfBranch(pull.head.ref) } : none(sha);
      } catch {
        return none(sha);
      }
    }),
  );
}
