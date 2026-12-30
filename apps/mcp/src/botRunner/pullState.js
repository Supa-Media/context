/**
 * How a helper's pull request is doing, for the work list of a bot that runs on Tex (SUPA-367): Tex has no GitHub access,
 * and the box that opened it may be gone, so the gateway asks GitHub when Tex asks after the helper (`tools/texBotBox.js`).
 *
 * The box is untrusted and names the pull request itself, so it is read only when its repository is one the bot's
 * environment lists, on a token of its own that covers those repositories and can only read. Nothing keeps the token.
 */

import { GITHUB_API, githubHeaders } from "../data/connect/githubApp.js";
import { botGithubFor, githubSecrets } from "./github.js";

const PULL = /^([\w.-]{1,100}\/[\w.-]{1,100})#([1-9]\d{0,8})$/;
const SHA = /^[0-9a-f]{40}$/;
const READ_ONLY = Object.freeze({ pull_requests: "read", checks: "read", statuses: "read" });
const RED = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
const HELD_MS = 60_000;
const HELD_MAX = 500;
/** Read once a minute, for one workspace: `<workspaceId>|<owner/repo#n>` → `{state, until}`. */
const held = new Map();

/** For tests: forget what was read. */
export const forgetPulls = () => held.clear();

/** "red" as soon as one check is, "running" while any is, "green" once all are done, "none" with no checks. */
function checksOf(runs, status) {
  const list = Array.isArray(runs?.check_runs) ? runs.check_runs : [];
  const statuses = Number(status?.total_count) > 0 ? status.state : null;
  if (list.some((run) => RED.has(run?.conclusion)) || ["failure", "error"].includes(statuses)) return "red";
  if (list.some((run) => run?.status !== "completed") || statuses === "pending") return "running";
  return list.length > 0 || statuses === "success" ? "green" : "none";
}

/**
 * `{url, state: "open" | "merged" | "closed", checks, head}` for `pull` ("owner/repo#12"), or null when it is none of
 * `repos` or couldn't be read. `checks` and `head` are null once it is no longer open.
 */
export async function pullState(env, { workspaceId, pull, repos, closureOnly = false, fetcher = fetch, now = Date.now() }) {
  const named = PULL.exec(pull ?? "");
  const mine = (Array.isArray(repos) ? repos : []).some((repo) => typeof repo === "string" && repo.toLowerCase() === named?.[1].toLowerCase());
  if (named === null || !mine || !(await botGithubFor(env, workspaceId))) return null;
  const key = `${workspaceId}|${pull}`;
  const kept = held.get(key);
  if (!closureOnly && kept !== undefined && kept.until > now) return kept.state;
  const [, repo, number] = named;
  const token = (await githubSecrets(env, { workspaceId, repos: [repo], exact: true, permissions: READ_ONLY, fetcher })).find((each) => each.host === "api.github.com");
  if (token === undefined) return null;
  const get = async (path) => {
    const response = await fetcher(`${GITHUB_API}/repos/${repo}${path}`, { headers: { ...githubHeaders(""), "user-agent": "context-bot-runner", authorization: token.value }, redirect: "manual", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error("unread");
    return response.json();
  };
  try {
    const said = await get(`/pulls/${number}`);
    if (!["open", "closed"].includes(said?.state)) return null;
    if (closureOnly) return said.state === "closed" ? { closedAt: Date.parse(said.closed_at) } : null;
    const url = `https://github.com/${repo}/pull/${number}`;
    const head = SHA.test(said?.head?.sha ?? "") ? said.head.sha : null;
    let state = { url, state: said?.merged === true ? "merged" : "closed", checks: null, head: null };
    if (said?.state === "open" && head === null) return null;
    if (said?.state === "open") {
      const [runs, status] = await Promise.all([get(`/commits/${head}/check-runs?per_page=100`), get(`/commits/${head}/status`)]);
      state = { url, state: "open", checks: checksOf(runs, status), head };
    }
    if (held.size >= HELD_MAX) held.delete(held.keys().next().value);
    held.set(key, { state, until: now + HELD_MS });
    return state;
  } catch {
    return null;
  }
}
