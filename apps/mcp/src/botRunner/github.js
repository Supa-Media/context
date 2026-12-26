/**
 * A bot run's GitHub identity (`projects/bot-runner`, SUPA-208; brief approved by Dev and Seyi 2026-12-12 10:55 AM ET).
 *
 * One GitHub App, installed on the org's repositories, is the bots' GitHub account. For each run the gateway mints a
 * short-lived installation token (an hour at most, GitHub's own limit) from the App's key, with Web Crypto only, and
 * hands it to the run as **secrets**: header values the runner's outbound intercept adds to the container's requests to
 * `github.com` (git, as `x-access-token` Basic) and `api.github.com` (`gh`, as `token`). The container never holds the
 * token: it is not in `run.env`, a file, an argument or a log, and nothing here keeps it after the answer.
 *
 * The token asks for `contents`, `pull_requests`, `actions`, `statuses` and `workflows` write and `checks` read,
 * whatever the App is later given: no administration and no secrets, so a bot can push branches (workflow files
 * included), open pull requests, start or re-run an Actions run and post a commit status, but can't change a ruleset
 * or a secret (Actions and statuses write: Seyi, 2026-12-12 4:21 PM ET; workflows write: Dev2, 2026-12-16 1:53 PM ET
 * and 2026-12-16 11:53 PM ET, because pushes touching `.github/workflows/` were refused and held off-convex,
 * clean-urls and tex#921). A workflow change still lands only through a pull request and its required checks. When the bot's environment lists repositories the token is narrowed to them.
 *
 * Config (gateway env): `BOT_GITHUB_APP_ID`, `BOT_GITHUB_INSTALLATION_ID`, the secret `BOT_GITHUB_APP_KEY` (PEM; GitHub's
 * PKCS#1 `BEGIN RSA PRIVATE KEY` works as it is, and `openssl pkcs8 -topk8 -nocrypt` gives PKCS#8), and for commit
 * authorship `BOT_GITHUB_APP_SLUG` and `BOT_GITHUB_BOT_USER_ID`. `BOT_GITHUB_WORKSPACES` names the workspaces the App is
 * for (`botGithubFor`). Any of the first three unset, or a workspace not named: no secrets. Setup: `docs/bot-github-app.md`.
 */

import { sha256Hex } from "../controlPlane/client.js";
import { GITHUB_API, appJwt, githubHeaders } from "../data/connect/githubApp.js";

/** What a run's token may do. */
export const BOT_GITHUB_PERMISSIONS = Object.freeze({ contents: "write", pull_requests: "write", checks: "read", actions: "write", statuses: "write", workflows: "write" });

const NUMBER = /^[0-9]{1,15}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_REPOS = 50;
const WORKSPACE_HASH = /^[0-9a-f]{64}$/;

/** The bots' App, or null when this deployment has none. */
export function botGithubAppOf(env) {
  const id = String(env?.BOT_GITHUB_APP_ID ?? "").trim();
  const installation = String(env?.BOT_GITHUB_INSTALLATION_ID ?? "").trim();
  // A key pasted with its line breaks written out as \n reads the same.
  const key = String(env?.BOT_GITHUB_APP_KEY ?? "").replace(/\\n/g, "\n");
  if (!NUMBER.test(id) || !NUMBER.test(installation) || !key.includes("PRIVATE KEY")) return null;
  return { id, installation, key };
}

/**
 * Whether the bots have an App here, for code that only has to know. The workspace objects' own Worker decides whether a
 * run on a computer starts, and is told `BOT_GITHUB_ON` instead of being given the key, which stays with the gateway.
 */
export const botGithubOn = (env) => botGithubAppOf(env) !== null || env?.BOT_GITHUB_ON === "yes";

/**
 * Whether the App is for this workspace: `BOT_GITHUB_WORKSPACES` lists the SHA-256 of each one's permanent id, split on
 * commas. By id and not by name, because a deleted workspace's name can be taken again; hashed, because this repository
 * is public. Unset, or nothing readable in it, means no workspace.
 */
export async function botGithubFor(env, workspaceId) {
  if (typeof workspaceId !== "string" || workspaceId === "") return false;
  const named = String(env?.BOT_GITHUB_WORKSPACES ?? "").split(",").map((each) => each.trim()).filter((each) => WORKSPACE_HASH.test(each));
  return named.length > 0 && named.includes(await sha256Hex(workspaceId));
}

/**
 * Repository names as GitHub's token request takes them (no owner): from `owner/name`, `name`, or a github.com https
 * or ssh address. Anything else is dropped.
 */
export function repoNamesOf(repos) {
  const names = [];
  for (const repo of Array.isArray(repos) ? repos : []) {
    if (typeof repo !== "string") continue;
    const path = repo
      .trim()
      .replace(/^https:\/\/github\.com\//i, "")
      .replace(/^git@github\.com:/i, "")
      .replace(/\.git$/i, "")
      .replace(/\/+$/, "");
    const parts = path.split("/");
    if (parts.length > 2 || !parts.every((part) => REPO.test(part) && part !== "." && part !== "..")) continue;
    const name = parts[parts.length - 1];
    if (!names.includes(name)) names.push(name);
  }
  return names.slice(0, MAX_REPOS);
}

/** The header values the intercept injects for `token`; none for no token. */
export function tokenSecrets(token) {
  if (typeof token !== "string" || token === "") return [];
  return [
    { host: "github.com", header: "Authorization", value: `Basic ${btoa(`x-access-token:${token}`)}` },
    { host: "api.github.com", header: "Authorization", value: `token ${token}` },
  ];
}

// GitHub accepts short names during minting. Check the returned owners too.
export function matchesRepositories(repos, granted) {
  if (!Array.isArray(repos) || !repos.length || !Array.isArray(granted) || granted.length !== repos.length) return false;
  const names = new Set(repos.map(repo => repo.toLowerCase()));
  return granted.every(row => typeof row?.full_name === "string" && names.delete(row.full_name.toLowerCase())) && !names.size;
}

/**
 * The run's GitHub secrets: `[]` when the App isn't set up or isn't for `workspaceId` (the session's own, never one a
 * card, note or request names), the repositories named can't be read, or GitHub refuses.
 * `repos` absent asks for every repository the installation has; a list that names none we can read mints nothing,
 * so it never widens to all of them.
 */
export async function githubSecrets(env, { workspaceId, repos, exact = false, permissions = BOT_GITHUB_PERMISSIONS, fetcher = fetch, nowMs = Date.now() } = {}) {
  const app = botGithubAppOf(env);
  if (app === null || (exact && !repos?.length)) return [];
  if (!(await botGithubFor(env, workspaceId))) return [];
  const body = { permissions };
  if (repos !== undefined && repos !== null) {
    const names = repoNamesOf(repos);
    if (names.length === 0) return [];
    body.repositories = names;
  }
  try {
    const jwt = await appJwt(app, nowMs);
    const response = await fetcher(`${GITHUB_API}/app/installations/${app.installation}/access_tokens`, {
      method: "POST",
      headers: { ...githubHeaders(jwt), "content-type": "application/json", "user-agent": "context-bot-runner" },
      body: JSON.stringify(body),
    });
    if (response.status !== 201) return [];
    const minted = await response.json();
    if (exact && !matchesRepositories(repos, minted?.repositories)) return [];
    return tokenSecrets(minted?.token);
  } catch {
    return [];
  }
}

/** Who the run's commits are by: the bot's name and the App's noreply address, or null without the App's slug and id. */
export function gitIdentityOf(env, botName) {
  const slug = String(env?.BOT_GITHUB_APP_SLUG ?? "").trim();
  const userId = String(env?.BOT_GITHUB_BOT_USER_ID ?? "").trim();
  if (!SLUG.test(slug) || !NUMBER.test(userId)) return null;
  // Only characters a commit header takes as a name: no line breaks, no angle brackets.
  const name = String(botName ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return { name: name === "" ? slug : name, email: `${userId}+${slug}[bot]@users.noreply.github.com` };
}
