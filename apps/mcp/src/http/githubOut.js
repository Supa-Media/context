/**
 * GitHub, for a bot's run on its person's own computer (docs/decisions/app-and-console/computer-logins.md). Context mints
 * the bots' GitHub App's token (`botRunner/github.js`), adds it to the run's request and never sends it to the computer.
 *
 * WHICH REPOSITORIES. The ones in the environment its person approved, kept with the run when it started
 * (`workspaceStore/loginRuns.js`), and only where the App is for that workspace. The token is made for exactly those, so
 * GitHub itself refuses every other; the addresses are held to them here as well.
 *
 * WHAT IS REACHED. On github.com, git's own three addresses of those repositories get the token. Anything else there may
 * be read as a stranger reads it, with no login: a public repository to clone, a release to download. On api.github.com,
 * the parts of a repository a bot works with, GraphQL (which `gh` uses) and search. Nothing that makes a login, or changes
 * who may use a repository.
 */

import { sha256Hex } from "../controlPlane.js";
import { botGithubAppOf, botGithubFor, githubSecrets } from "../botRunner/github.js";

export const GITHUB_HOSTS = Object.freeze(["github.com", "api.github.com"]);

/** Whether an environment's `repos` can be worked with from a computer in this workspace. */
export const githubFor = async (env, workspaceId, repos) => Array.isArray(repos) && repos.length > 0 && botGithubAppOf(env) !== null && (await botGithubFor(env, workspaceId));

const GIT = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/;
const SERVICE = /^\?service=git-(upload|receive)-pack$/;
/** The parts of a repository a bot works with. Not its keys, hooks, people, settings, environments or secrets. */
const AREAS = new Set(["assignees", "branches", "check-runs", "check-suites", "comments", "commits", "compare", "contents", "contributors", "git", "issues", "labels", "languages", "license", "merges", "milestones", "pulls", "readme", "releases", "stats", "status", "statuses", "tags", "tarball", "topics", "zipball"]);
/** Of Actions, what a run did and starting one. Not its secrets, variables, runners or permissions. */
const ACTIONS = new Set(["artifacts", "jobs", "runs", "workflows"]);
const READS = new Set(["GET", "HEAD"]);
const ANYWHERE = /^\/(rate_limit|meta|search\/(code|commits|issues|repositories))?$/;

/** A path in every spelling a server might read it in, or null when one steps out of where it seems to be. */
function spellings(path) {
  try {
    decodeURIComponent(path);
  } catch {
    return null;
  }
  const all = [];
  let text = path;
  for (let pass = 0; pass < 4; pass += 1) {
    if (/[\\\u0000-\u001f]/.test(text) || text.split("/").some((part) => part === "." || part === "..")) return null;
    all.push(text);
    // One escape at a time, so a name with a percent sign of its own (`100%25.txt`) is only that.
    const next = text.replace(/%([0-7][0-9a-f])/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
    if (next === text) return all;
    text = next;
  }
  return null;
}

/** A branch's protection, whose branch may have slashes in its name: refused here, though the token has no right to it. */
const PROTECTION = /^\/(repos\/[^/]+\/[^/]+|repositories\/\d+)\/branches\/.+\/protection(\/|$)/i;

const working = ([area, more], method) => (area === undefined ? READS.has(method) : area === "actions" ? ACTIONS.has(more) : AREAS.has(area));

/** What a request to GitHub is: "token", "stranger" (sent with no login), or null when it isn't sent. */
export function githubRequest(url, method, repos) {
  const listed = (owner, name) => repos.some((repo) => repo.toLowerCase() === `${owner}/${name}`.toLowerCase());
  const { pathname: path, search } = url;
  const read = spellings(path);
  if (read === null) return null;
  if (url.hostname === "github.com") {
    const [, owner, name, what] = GIT.exec(path) ?? [];
    const git = what !== undefined && (what === "info/refs" ? method === "GET" && SERVICE.test(search) : method === "POST" && search === "");
    if (git && listed(owner, name)) return "token";
    return READS.has(method) || (git && what === "git-upload-pack") ? "stranger" : null;
  }
  if (read.some((each) => PROTECTION.test(each))) return null;
  if (path === "/graphql") return method === "POST" && search === "" ? "token" : null;
  if (ANYWHERE.test(path)) return READS.has(method) ? "token" : null;
  const [, top, ...rest] = path.split("/");
  if (top === "repos") return listed(rest[0], rest[1]) && working(rest.slice(2), method) ? "token" : null;
  // The next page of a list, as GitHub's own links write it: by the repository's number, which only the token can hold to.
  if (top === "repositories") return /^\d{1,15}$/.test(rest[0] ?? "") && rest.length > 1 && READS.has(method) && working(rest.slice(1), method) ? "token" : null;
  return null;
}

const HELD_MS = 10 * 60_000;
const HELD_MAX = 200;
/** The workspace and its repositories → a token for exactly those, used again for a while: `git` alone asks three times. */
const held = new Map();
export const forgetGithub = () => held.clear();

/** The one login for `host`, `{header, value}`, or null. Asked on every request: is the App still for this workspace. */
export async function githubLogin(env, { workspaceId, repos, host, fetcher, now }) {
  if (!(await githubFor(env, workspaceId, repos))) return null;
  const key = await sha256Hex(JSON.stringify([workspaceId, [...repos].sort()]));
  let kept = held.get(key);
  if (kept === undefined || kept.until <= now()) {
    held.delete(key);
    const secrets = await githubSecrets(env, { workspaceId, repos, exact: true, fetcher });
    if (secrets.length === 0) return null;
    kept = { secrets, until: now() + HELD_MS };
    if (held.size >= HELD_MAX) held.delete(held.keys().next().value);
    held.set(key, kept);
  }
  const login = kept.secrets.find((each) => each.host === host);
  return login === undefined ? null : { ...login, forget: () => held.delete(key) };
}
