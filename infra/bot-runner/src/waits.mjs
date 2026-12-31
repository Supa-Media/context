/**
 * What a thread may wait on instead of asking for it in a loop (SUPA-473; Seyi, 2026-12-27: "keep the runner, because
 * this can scale to checking other things"). On 2026-12-27 about half of a coordinator's thread time went on commands
 * that asked GitHub again and again whether checks had finished.
 *
 *   thread-steps 3 wait checks acme/app#12
 *
 * The thread says what it waits on and ends, so it holds no slot. The runner looks every `PULLS_MS` (`signals.js`), once
 * for each thing however many threads wait on it, and signals the coordinator once when it is over: `wait_passed` or
 * `wait_failed`. The coordinator's loop keeps the run going meanwhile, without a model turn (`coordinator.mjs`).
 *
 * `WAITS` is the whole list. To add another thing, add an entry: how it is named, how it is said, and how to look.
 * Pure, for the runner and the box alike. The looking is done in the box (`threadWaits.mjs`), so no token is held here:
 * the run's own intercept adds it.
 */

/** A wait is handed back to the coordinator after this long, finished or not. */
export const MAX_WAIT_MS = 60 * 60_000;
/** Things looked at in one round; the rest are looked at in the next. */
export const MAX_LOOKS = 30;
const API = "https://api.github.com";
const REQUEST_MS = 15_000;
/** Runs of a workflow compared with one merge in a round. */
const MAX_COMPARED = 3;

const REPO = "[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}";
const PULL = new RegExp(`^(?:https://github\\.com/)?(${REPO})(?:#|/pull/)([1-9]\\d{0,8})/?$`);
const RUN = new RegExp(`^https://github\\.com/(${REPO})/actions/runs/([1-9]\\d{0,19})(?:[/?#]\\S*)?$`);
const dotted = (repo) => repo.split("/").some((part) => /^\.+$/.test(part));
const pullName = (text) => {
  const [, repo, number] = PULL.exec(text) ?? [];
  return repo && !dotted(repo) ? `${repo}#${number}` : null;
};
const runName = (text) => {
  const [, repo, id] = RUN.exec(text) ?? [];
  return repo && !dotted(repo) ? `https://github.com/${repo}/actions/runs/${id}` : null;
};

const RED = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED", "ERROR"]);

/** "passed", "failed" or null (still going, or not known) for the checks on a commit, from GitHub's list of them. */
function checksOf(rollup) {
  const latest = new Map();
  for (const each of rollup?.contexts?.nodes ?? []) {
    const status = each?.state !== undefined;
    const name = status ? "status " + each.context : [each?.checkSuite?.workflowRun?.workflow?.name, each?.name].join(" / ");
    const at = Date.parse(each?.startedAt ?? each?.createdAt ?? "") || 0;
    // Run again, a check is listed twice: the newer one counts.
    if (!latest.has(name) || at >= latest.get(name).at) latest.set(name, { at, state: status ? (each.state === "EXPECTED" ? "PENDING" : each.state) : each?.status === "COMPLETED" ? each.conclusion : "PENDING" });
  }
  const states = [...latest.values()].map(({ state }) => state);
  if (states.some((state) => RED.has(state))) return "failed";
  if (!states.length || states.includes("PENDING") || rollup.contexts.pageInfo?.hasNextPage) return null;
  return states.includes("CANCELLED") ? "failed" : "passed";
}

/** What GitHub says of each pull request, all asked in one question: `{ over, merge, mergedAt }`, none for one it didn't answer. */
async function pullsOf(names, github) {
  const asked = names.map((name, i) => {
    const [repo, number] = name.split("#");
    const [owner, short] = repo.split("/");
    return `p${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(short)}) { pullRequest(number: ${Number(number)}) { state mergedAt mergeCommit { oid } headRefOid ` +
      "commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage } nodes { " +
      "... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { workflow { name } } } } ... on StatusContext { context state createdAt } } } } } } } } }";
  });
  const { data, errors = [] } = await github("/graphql", { query: `query { ${asked.join(" ")} }` });
  const spoiled = new Set(errors.map((error) => error?.path?.[0]));
  const said = new Map();
  if (spoiled.has(undefined)) return said;
  for (const [i, name] of names.entries()) {
    const pull = spoiled.has(`p${i}`) ? null : data?.[`p${i}`]?.pullRequest;
    if (!pull) continue;
    if (pull.state === "MERGED") said.set(name, { over: "passed", merge: pull.mergeCommit?.oid ?? null, mergedAt: Date.parse(pull.mergedAt) });
    else if (pull.state !== "OPEN") said.set(name, { over: "failed" });
    else {
      const commit = pull.commits?.nodes?.[0]?.commit;
      // The last listed commit can lag a push; its checks say nothing about the new one.
      said.set(name, { over: commit?.oid === pull.headRefOid ? checksOf(commit?.statusCheckRollup) : null });
    }
  }
  return said;
}

const good = (conclusion) => ["success", "neutral", "skipped"].includes(conclusion);
// The same definition of a production deploy workflow `apps/mcp/src/data/connect/githubDeploys.js` uses, and its one
// gate job: a run whose only failed job is that gate was refused, not a deploy that broke.
const DEPLOY_WORD = /\b(deploy|deploys|release|publish|ship)\b/i;
const PRODUCTION_WORD = /\b(prod|production)\b/i;
const GATE_JOBS = new Map([["Deploy to Production", ["Require the full checks to be green on main"]]]);
function prodDeploy(w) {
  const name = String(w?.name ?? "");
  // An OTA upload is dispatched from a deploy run and ships only its exported bundle, so its own success says
  // nothing about the backends a merge is live in; the deploy workflow that produced the bundle decides that.
  if (/\bOTA\b|over[- ]the[- ]air/i.test(name)) return false;
  const file = String(w?.path ?? "").split("/").pop().replace(/\.ya?ml$/i, "").replace(/[-_.]+/g, " ");
  const says = (words) => DEPLOY_WORD.test(words) && PRODUCTION_WORD.test(words);
  return says(name) || says(file);
}
/** true refused at gate, false a real failure, null when the jobs could not be read (never treat unknown as failed). */
async function refusedAtGate(github, repo, run) {
  const gates = GATE_JOBS.get(String(run.workflowName ?? run.name ?? ""));
  if (gates === undefined || run.status !== "completed" || good(run.conclusion)) return false;
  let jobs;
  try { jobs = await github(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`); } catch { return null; }
  const failed = (jobs?.jobs ?? []).filter((job) => job?.conclusion != null && !good(String(job.conclusion)));
  return failed.length === 1 && gates.includes(failed[0].name);
}

/** Whether a merge is live: a finished production deploy has it, or the deploy or main's full checks that have it failed. */
async function deployOf(repo, { merge, mergedAt }, workflowsOf, runsOf, github) {
  if (!merge || !Number.isFinite(mergedAt)) return null;
  const has = async (run) => run.head_sha === merge || ["ahead", "identical"].includes((await github(`/repos/${repo}/compare/${merge}...${run.head_sha}?per_page=1&page=2`)).status);
  let workflows;
  try { workflows = await workflowsOf(repo); } catch { return null; }
  const deployers = workflows.filter(prodDeploy);
  if (deployers.length === 0) return null;
  // The newest runs of every production deploy workflow, across renamed or additional ones, since the merge.
  const all = [];
  for (const wf of deployers) {
    let runs;
    try { runs = await runsOf(repo, wf.id, ""); } catch { return null; }
    for (const run of runs) all.push({ ...run, workflowName: wf.name });
  }
  all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  // A minute of slack for GitHub's clocks; `has` is what decides.
  const found = [];
  for (const run of all.filter((each) => each.conclusion !== "cancelled" && Date.parse(each.created_at) >= mergedAt - 60_000)) {
    if (found.length >= MAX_COMPARED) break;
    if (await has(run)) found.push(run);
  }
  const effective = [];
  for (const run of found) {
    const refused = await refusedAtGate(github, repo, run);
    if (refused === null) return null;
    if (!refused) effective.push(run);
  }
  if (effective.some((run) => run.status === "completed" && good(run.conclusion))) return "passed";
  if (effective.length) return effective[0].status === "completed" ? "failed" : null;
  // Main's full checks failing while the deploy is refused or absent still says the merge does not stand.
  const full = workflows.find((w) => w.name === "Full checks" || String(w.path ?? "").endsWith("/full-checks.yml"));
  if (full === undefined) return null;
  let fullRuns;
  try { fullRuns = await runsOf(repo, full.id, "&branch=main"); } catch { return null; }
  // Every one of them, not the newest alone: two can go at once, and the older may still pass and deploy the merge.
  let red = 0;
  for (const run of fullRuns) {
    if (red >= MAX_COMPARED) break;
    if (run.conclusion === "cancelled" || Date.parse(run.created_at) < mergedAt - 60_000 || !(await has(run))) continue;
    if (run.status !== "completed" || good(run.conclusion)) return null;
    red += 1;
  }
  return red > 0 ? "failed" : null;
}

const byRepo = (name) => name.split("#")[0];

/**
 * Each kind: `name(text)` its one spelling or null, `say(name)` it in words, and `look(names, tools)` a map from name to
 * "passed" or "failed", with nothing for one that is still going or could not be read.
 */
export const WAITS = Object.freeze({
  checks: {
    use: "checks OWNER/REPO#12 (the checks on a pull request)",
    name: pullName, say: (name) => `the checks on ${name}`,
    look: async (names, { pulls }) => new Map(names.map((name) => [name, pulls.get(name)?.over])),
  },
  live: {
    use: "live OWNER/REPO#12 (that pull request merged, main's full checks and the production deploy)",
    name: pullName, say: (name) => `${name} to be live in production`,
    async look(names, { pulls, github }) {
      const kept = new Map();
      // Newest first from GitHub. One list for a repository, however many merges wait on it.
      const workflowList = (repo) => {
        const key = repo + "/workflows";
        if (!kept.has(key)) kept.set(key, github(`/repos/${repo}/actions/workflows?per_page=100`).then((said) => said.workflows ?? []));
        return kept.get(key);
      };
      const runsOf = (repo, id, extra = "") => {
        const key = repo + "/runs/" + id + extra;
        if (!kept.has(key)) kept.set(key, github(`/repos/${repo}/actions/workflows/${id}/runs?per_page=20${extra}`).then((said) => said.workflow_runs ?? []));
        return kept.get(key);
      };
      const over = new Map();
      for (const name of names) {
        const pull = pulls.get(name);
        over.set(name, pull?.over === "passed" ? (pull.merge ? await deployOf(byRepo(name), pull, workflowList, runsOf, github).catch(() => null) : null) : pull?.over === "failed" ? "failed" : null);
      }
      return over;
    },
  },
  run: {
    use: "run https://github.com/OWNER/REPO/actions/runs/123 (one GitHub Actions run)",
    name: runName, say: (name) => `the run ${name}`,
    async look(names, { github }) {
      const over = new Map();
      for (const name of names) {
        const [, repo, id] = RUN.exec(name);
        const said = await github(`/repos/${repo}/actions/runs/${id}`).catch(() => null);
        over.set(name, said?.status === "completed" ? (good(said.conclusion) ? "passed" : "failed") : null);
      }
      return over;
    },
  },
});

/** `{ kind, which }` with `which` in its one spelling, or null for anything that isn't on the list. */
export function waitOf(kind, which) {
  const name = typeof kind === "string" && typeof which === "string" && Object.hasOwn(WAITS, kind) ? WAITS[kind].name(which.trim()) : null;
  return name === null ? null : { kind, which: name };
}
export const waitKey = ({ kind, which }) => kind + " " + which;
export const waitText = ({ kind, which }) => WAITS[kind].say(which);

/** Looks at each of `waits` once: a map from `waitKey` to "passed" or "failed", for those that are over. */
export async function lookAt(waits, request = fetch, api = API) {
  const github = async (path, body) => {
    const response = await request(api + path, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(REQUEST_MS), ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: "Bearer placeholder-injected", Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "context-bot-runner" },
    });
    if (!response.ok) throw Error("GitHub said " + response.status);
    return response.json();
  };
  const names = (kind) => [...new Set(waits.filter((each) => each.kind === kind).map(({ which }) => which))];
  // A pull request whose checks and whose release are both waited on is still asked about once.
  const asked = [...new Set([...names("checks"), ...names("live")])];
  const pulls = asked.length ? await pullsOf(asked, github).catch(() => new Map()) : new Map();
  const over = new Map();
  for (const [kind, { look }] of Object.entries(WAITS)) {
    if (!names(kind).length) continue;
    const said = await look(names(kind), { pulls, github }).catch(() => new Map());
    for (const [which, how] of said) if (how === "passed" || how === "failed") over.set(waitKey({ kind, which }), how);
  }
  return over;
}

/** The runner's command in the box: LOOKS is `[{ kind, which }]`; it prints `{ over: [[key, how]] }`. */
export const LOOK_COMMAND = Object.freeze(["node", "/usr/local/lib/threadWaits.mjs"]);
