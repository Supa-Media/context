const now = () => Date.now();

export function createGithubState() {
  return { cache: new Map(), counters: new Map(), budgets: new Map(), runs: new Map(), deployWorkflows: new Set(), commits: new Set(), checks: new Set(), sweptAt: 0, cacheEpoch: 0 };
}

/** Drops expired read-cache entries at most once a minute, so a key nobody asks for again does not stay for ever. */
function sweepCache(state, at) {
  if (at - (state.sweptAt ?? 0) < 60_000) return;
  state.sweptAt = at;
  for (const [key, item] of state.cache) if (!(item.expires > at)) state.cache.delete(key);
}

function resourceFor(url) {
  const path = url.pathname.toLowerCase();
  if (/\/actions\/(workflows|runs|jobs)(\/|$)/.test(path) || /\/(check-runs|check-suites)(\/|$)/.test(path) || /\/commits\/[^/]+\/(check-runs|status)(\/|$)/.test(path)) return "actions";
  if (path === "/graphql" || path.startsWith("/search/") || /\/rate_limit$/.test(path)) return null;
  return "core";
}

function cacheTtl(request) {
  if (request.method !== "GET") return 0;
  const url = new URL(request.url);
  if (!resourceFor(url)) return 0;
  const path = url.pathname;
  if (/\/actions\/(?:runs|jobs)\/\d+\/(?:attempts\/\d+\/)?logs(?:\/|$)/i.test(path)) return 0;
  if (/\/actions\/workflows(?:\?|$)/.test(path)) return 60 * 60 * 1000;
  return 20 * 1000;
}

function essentialRead(url) {
  const path = url.pathname.toLowerCase();
  return /\/(?:commits|branches)\/main(?:\/|$)/.test(path)
    || /\/compare\/main(?:\.\.\.|$)/.test(path)
    || /\/actions\/workflows(?:\/|$)/.test(path)
    || /\/pulls\/\d+\/(?:commits|checks|statuses)/.test(path)
    || /\/commits\/[^/]+\/(?:check-runs|status)/.test(path);
}

function isUnknownRead(url) {
  const path = url.pathname.toLowerCase();
  return /\/actions\/runs\/\d+(?:\/(?:jobs(?:\/\d+)?|logs))?$/.test(path)
    || /\/actions\/jobs\/\d+(?:\/logs)?$/.test(path)
    || /\/(?:check-runs|check-suites)\/\d+(?:\/check-runs)?$/.test(path);
}

function runIdOf(url) {
  return url.pathname.match(/\/actions\/runs\/(\d+)/)?.[1] ?? null;
}

async function rememberResponse(state, url, response, cacheEpoch = state.cacheEpoch ?? 0) {
  if (response.status !== 200) return;
  let body;
  try { body = await response.clone().json(); } catch { return; }
  // A write may land while the body is still being read; do not relearn pre-write identities afterwards.
  if ((state.cacheEpoch ?? 0) !== cacheEpoch) return;
  const workflows = body.workflows ?? (body.workflow ? [body.workflow] : []);
  for (const workflow of workflows) {
    if (workflow?.id != null && /deploy/i.test(`${workflow.name ?? ""} ${workflow.path ?? ""}`)) state.deployWorkflows.add(String(workflow.id));
  }
  const rows = body.workflow_runs ?? (body.workflow_run ? [body.workflow_run] : body.id && (body.head_branch || body.path) ? [body] : []);
  for (const run of rows) {
    if (run?.id == null) continue;
    const protectedRun = String(run.head_branch ?? "").toLowerCase() === "main" || state.deployWorkflows.has(String(run.workflow_id)) || /deploy/i.test(`${run.name ?? ""} ${run.path ?? ""}`);
    state.runs.set(String(run.id), protectedRun);
  }
  const parentRun = runIdOf(url);
  if (parentRun && state.runs.has(parentRun) && /\/jobs(?:\/|$)/.test(url.pathname)) {
    for (const job of body.jobs ?? []) if (job?.id != null) state.runs.set(`job:${job.id}`, state.runs.get(parentRun));
  }
  // Learn the head commits and check ids that the runner has already seen for main, deploys and pull requests.
  if (/\/actions\/runs(?:\/|$)/.test(url.pathname)) {
    for (const run of rows) if (run?.head_sha && state.runs.get(String(run.id)) === true) state.commits.add(String(run.head_sha).toLowerCase());
  }
  if (/\/pulls\/\d+\/commits$/.test(url.pathname)) {
    for (const commit of Array.isArray(body) ? body : []) if (commit?.sha) state.commits.add(String(commit.sha).toLowerCase());
  }
  const commitChecks = url.pathname.match(/\/commits\/([^/]+)\/(?:check-runs|status)$/);
  if (commitChecks && state.commits.has(decodeURIComponent(commitChecks[1]).toLowerCase())) {
    for (const check of body.check_runs ?? (body.check_run ? [body.check_run] : [])) if (check?.id != null) state.checks.add(String(check.id));
  }
  const checkRun = url.pathname.match(/\/(?:check-runs|check-suites)\/(\d+)$/);
  if (checkRun && (body.check_run || body.check_suite || body.id != null)) state.checks.add(checkRun[1]);
}

function parseRate(response) {
  const remainingHeader = response.headers.get("x-ratelimit-remaining");
  const resetHeader = response.headers.get("x-ratelimit-reset");
  if (remainingHeader === null || resetHeader === null) return null;
  if (remainingHeader.trim() === "" || resetHeader.trim() === "") return null;
  const remaining = Number(remainingHeader);
  const reset = Number(resetHeader);
  if (!Number.isFinite(remaining) || !Number.isFinite(reset)) return null;
  return { remaining, reset };
}

function updateCounter(state, endpoint, point) {
  const countersByResource = state.counters;
  const prior = countersByResource.get(endpoint);
  // A missing or contradictory reset makes the figure unknown until a later response agrees.
  if (!point || (prior && prior.reset !== point.reset)) countersByResource.set(endpoint, null);
  else countersByResource.set(endpoint, { ...point, seenAt: now() });
}

function reservation(state, endpoint) {
  const point = state.counters.get(endpoint);
  return point && point.reset * 1000 > now() && now() - (point.seenAt ?? now()) <= 60_000 ? point.remaining : null;
}

export function invalidateGithubAnswers(state) {
  if (state) {
    state.cache.clear();
    state.runs.clear();
    state.deployWorkflows.clear();
    state.commits.clear();
    state.checks.clear();
    // A response already in flight when a write lands must not store pre-write data or learned identities.
    state.cacheEpoch = (state.cacheEpoch ?? 0) + 1;
  }
}

/** GitHub-only read cache and reserve. State is keyed by the owning runner object and never persisted. */
export async function githubFetch(request, props, fetcher = fetch) {
  const url = new URL(request.url);
  const state = props.state;
  const preview = props.preview === true;
  const standin = props.standin ?? null;
  // SUPA-432 route 2: a preview uses its GITHUB_STANDIN service binding and fails closed when it is absent.
  // It never falls back to api.github.com. Production and staging have no binding and keep using fetch.
  if (preview && !standin) return new Response("GitHub stand-in is not bound in this preview.", { status: 403 });
  const upstream = standin ? (req) => standin.fetch(req) : fetcher;
  const isGithub = url.hostname.toLowerCase().replace(/\.$/, "") === "api.github.com";
  if (!isGithub || !state) return upstream(request);
  if (request.method !== "GET" && request.method !== "HEAD") invalidateGithubAnswers(state);

  const cacheEnabled = props.cacheEnabled === true;
  const reserveMode = props.reserveMode;
  const ttl = cacheEnabled ? cacheTtl(request) : 0;
  if (state.cache.size > 0) sweepCache(state, now());
  const cacheKey = `${props.runKey ?? ""}\n${props.tokenless === true ? "tokenless" : "injected"}\n${url.href}\n${request.headers.get("accept") ?? ""}`;
  if (ttl > 0) {
    const item = state.cache.get(cacheKey);
    if (item && item.expires > now()) {
      console.log(JSON.stringify({ event: "github_read_cache", hit: true, ttlMs: ttl }));
      return item.response.clone();
    }
    if (item) state.cache.delete(cacheKey);
    console.log(JSON.stringify({ event: "github_read_cache", hit: false, ttlMs: ttl }));
  }

  const resource = resourceFor(url);
  if (request.method === "GET" && resource && reserveMode && reserveMode !== "off") {
    const endpoint = `${resource}:${url.origin}`;
    const remaining = reservation(state, endpoint);
    const budgetKey = `${props.runKey ?? ""}:${resource}`;
    let budget = state.budgets.get(budgetKey);
    const point = state.counters.get(endpoint);
    if (!budget || (budget.reset && budget.reset * 1000 <= now()) || (budget.reset && point && point.reset !== budget.reset)) budget = { reset: point?.reset ?? 0, count: 0, unknown: 0 };
    else if (!budget.reset && point) budget.reset = point.reset;
    budget.count += 1;
    const id = runIdOf(url);
    const knownRun = id !== null && state.runs.has(id);
    const jobId = url.pathname.match(/\/actions\/jobs\/(\d+)(?:\/logs)?$/)?.[1];
    const knownJob = jobId !== undefined && state.runs.has(`job:${jobId}`);
    const checkId = url.pathname.match(/\/(?:check-runs|check-suites)\/(\d+)(?:\/check-runs)?$/)?.[1];
    const checkKnown = checkId !== undefined && state.checks.has(checkId);
    const unknownRun = isUnknownRead(url) && !knownRun && !knownJob && !checkKnown;
    const essential = essentialRead(url);
    if (unknownRun) budget.unknown += 1;
    state.budgets.set(budgetKey, budget);
    const allowed = (essential || knownRun || knownJob || checkKnown || unknownRun)
      && budget.count <= 80 && (!unknownRun || budget.unknown <= 30);
    const wouldRefuse = remaining !== null && remaining < 1000 && !allowed;
    if (wouldRefuse && reserveMode === "on") {
      console.log(JSON.stringify({ event: "github_read_refused", resource, remaining }));
      return new Response("GitHub read reserve: bulk read limit reached.", { status: 429, headers: { "retry-after": "60" } });
    }
    console.log(JSON.stringify({ event: "github_read_reserve", resource, remaining, essential, unknownRun, count: budget.count, wouldRefuse }));
    if (remaining !== null && remaining < 200) console.log(JSON.stringify({ event: "github_read_low", resource, remaining }));
  }

  const cacheEpoch = state.cacheEpoch ?? 0;
  const response = await upstream(request);
  const rate = parseRate(response);
  if (resource) console.log(JSON.stringify({ event: "github_read_remaining", resource, remaining: rate?.remaining ?? null }));
  // Re-check the epoch after every await: a write clears state and bumps the epoch while a body or RPC is in flight.
  const current = () => (state.cacheEpoch ?? 0) === cacheEpoch;
  if (resource === "actions" && current()) await rememberResponse(state, url, response, cacheEpoch);
  if (resource && current()) updateCounter(state, `${resource}:${url.origin}`, rate);
  if (ttl > 0 && response.status === 200 && current()) {
    state.cache.set(cacheKey, { response: response.clone(), expires: now() + ttl });
  }
  return response;
}
