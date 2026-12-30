/**
 * What a run's container may reach, and which secrets Cloudflare adds on the way out (`projects/bot-runner/
 * environments-brief.md`, SUPA-208). Kept apart from the entrypoints (`egress.js`) so it can be tested without
 * Cloudflare.
 *
 * Each secret (`{host, header, value}`, from the gateway's `/runner/start`) is one HTTPS intercept handled by
 * `InjectSecrets`, which sets the header outside the container: the container holds a placeholder, never the value.
 * Context and injected model APIs use these routes. Google sign-in uses the environment's own network policy.
 *
 * - `full`: the internet is open; only the secrets' hosts are intercepted.
 * - `allowlist` (the default): closed, with every listed host (and github.com when the environment has repos) let
 *   through by `AllowHost`, on HTTPS and HTTP.
 * - `none`: closed but for the secrets' hosts.
 *
 * Hostname intercepts go first and none is registered twice: registering a host again would replace its handler,
 * and a passthrough must never take a secret's place.
 */

import botEnvironment from "../../../packages/shared/src/botEnvironment.cjs";
import { isCounted, WORK_HEADER } from "./answerCount.js";
import { OPENROUTER_HOST, openRouterChoice, openRouterRequest } from "./openRouter.js";

const { NETWORKS, hostMatches, hostOf } = botEnvironment;

/** Cloudflare's ceiling on a container's intercepts. */
export const MAX_INTERCEPTS = 128;
/** Where Cloudflare writes the CA its HTTPS intercepts sign with, once one is registered. */
export const CLOUDFLARE_CA = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
const HEADER = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization", "cookie"]);

/** The run's secrets, each well formed and on an exact host, the first per host kept. */
export function secretsOf(run) {
  const kept = [];
  for (const secret of Array.isArray(run?.secrets) ? run.secrets : []) {
    if (!secret || typeof secret.value !== "string" || secret.value === "" || /[\r\n\0]/.test(secret.value)) continue;
    if (typeof secret.header !== "string" || !HEADER.test(secret.header) || FORBIDDEN_HEADERS.has(secret.header.toLowerCase())) continue;
    const host = hostOf(secret.host);
    if (host === null || host.startsWith("*.") || kept.some((each) => each.host === host)) continue;
    // A model key marked for OpenRouter with a choice that can't be read is left out: it must never go out unlimited.
    const choice = openRouterChoice(secret.openRouter);
    if (secret.openRouter !== undefined && (choice === null || host !== OPENROUTER_HOST)) continue;
    kept.push({ host, header: secret.header, value: secret.value, ...(secret.codexAccount ? { codexAccount: secret.codexAccount, route: secret.route } : {}), ...(choice === null ? {} : { openRouter: choice }) });
  }
  return kept;
}

/**
 * `{enableInternet, intercepts: [{kind: "inject" | "allow", protocol: "https" | "http", host, props}], dropped}`.
 * Secret props carry the value; they live only in the intercepts, in memory, never in storage. `count` says whose run the
 * model's answers are counted on (`answerCount.js` `countOf`).
 */
export function egressPlan(run, count = null) {
  const environment = run?.environment && typeof run.environment === "object" ? run.environment : null;
  const network = NETWORKS.includes(environment?.network) ? environment.network : environment === null ? "full" : "allowlist";
  const secrets = secretsOf(run);
  const intercepts = secrets.map((secret) => ({ kind: "inject", protocol: "https", host: secret.host, props: { ...secret, ...(count !== null && (isCounted(secret) || (count.agentCacheFloor && secret.codexAccount && secret.host === "chatgpt.com")) ? { count } : {}) } }));
  if (network === "allowlist") {
    const listed = (Array.isArray(environment.hosts) ? environment.hosts : []).map(hostOf).filter((host) => host !== null);
    if (Array.isArray(environment.repos) && environment.repos.length > 0) listed.push("github.com", "api.github.com");
    const allowed = [];
    for (const host of listed) {
      // A secret's host keeps its injecting handler, and a wildcard covering one never shadows it (hosts go first).
      if (allowed.includes(host) || secrets.some((secret) => secret.host === host)) continue;
      allowed.push(host);
    }
    for (const protocol of ["https", "http"]) for (const host of allowed) intercepts.push({ kind: "allow", protocol, host, props: { host, protocol } });
  } else if (network === "full" && Array.isArray(environment?.repos) && environment.repos.length > 0) {
    // Full network stays open; these passthroughs only route GitHub API calls through the per-runner cache and
    // observe writes made by git over github.com.
    for (const host of ["github.com", "api.github.com"]) {
      if (!secrets.some((secret) => secret.host === host)) intercepts.push({ kind: "allow", protocol: "https", host, props: { host, protocol: "https" } });
    }
  }
  const dropped = Math.max(0, intercepts.length - MAX_INTERCEPTS);
  return { network, enableInternet: network === "full", intercepts: intercepts.slice(0, MAX_INTERCEPTS), dropped };
}

/**
 * The routing props the GitHub hosts' intercepts carry (`egress.js`): which runner object answers, which run's cache
 * and reserve to use, and the allowance flags. Built the same way at a run's start, its refresh and a helper box's
 * open and renewal so none of them replaces another with props that call into no runner.
 */
export function githubPropsOf(env, runnerKey, runKey = "") {
  return {
    runnerKey: runnerKey ?? "",
    runKey: String(runKey ?? ""),
    cacheEnabled: env?.GITHUB_READ_CACHE === "1",
    reserveMode: env?.GITHUB_CALL_RESERVE === "on" ? "on" : env?.GITHUB_CALL_RESERVE === "log" ? "log" : "off",
  };
}

/** One intercept with the GitHub routing props added on the GitHub hosts; any other host is left as it is. */
export function withGithubProps(intercept, github = {}) {
  const coversGithub = intercept.host === "github.com" || intercept.host === "api.github.com"
    || hostMatches(intercept.host, "github.com") || hostMatches(intercept.host, "api.github.com");
  return coversGithub
    ? { ...intercept, props: { ...intercept.props, ...github } } : intercept;
}

/**
 * Registers the plan on `box` (`box.js`) before it starts. Hostnames first, in the plan's order, so each secret's host
 * is held by its own handler.
 */
export function registerEgress(box, plan, github = {}) {
  for (const intercept of plan.intercepts) box.route(withGithubProps(intercept, github));
}

const refuse = () => new Response("Refused by the bot's environment.", { status: 403 });

/**
 * One request through a secret's intercept: only to its own host over HTTPS (the URL comes from the container's Host
 * header, so it is checked here), with the header set, and redirects handed back rather than followed, so the header
 * never goes anywhere else.
 */
export async function injectFetch(request, props, fetcher = fetch) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return refuse();
  }
  if (!props || url.protocol !== "https:" || url.hostname.toLowerCase().replace(/\.$/, "") !== props.host || url.port !== "") return refuse();
  const headers = new Headers(request.headers);
  // The public gateway health check must observe the unauthenticated boundary even when this host has an
  // Authorization secret injected for other calls. Keep this opt-out host-specific and strip its marker upstream.
  const publicGatewayProbe = ["context.lc", "mcp.context.lc"].includes(props.host) && headers.get("x-context-health-check") === "1";
  headers.delete("x-context-health-check");
  headers.delete(WORK_HEADER);
  // A counted answer is read as it passes, so it is asked for unpacked.
  if (props.count) headers.set("accept-encoding", "identity");
  if (props.codexAccount) {
    if (!["NO_CONSTRAINT", "us", "us_cr"].includes(props.route)) return refuse();
    if (request.method === "GET" && url.pathname === "/backend-api/wham/accounts/check") {
      return Response.json({ accounts: [{ id: "injected", workspace_backend_origin: "https://chatgpt.com", account_routing_override: props.route }] });
    }
    headers.delete("x-openai-account-routing-override");
    if (props.route !== "NO_CONSTRAINT") headers.set("x-openai-account-routing-override", props.route);
    if (request.method === "GET" && url.pathname === "/backend-api/codex/responses") return new Response(null, { status: 426 });
    // A ChatGPT sign-in must never authorize general account or conversation endpoints.
    const allowed = request.method === "GET" ? ["models"] : request.method === "POST" ? ["responses", "responses/compact"] : [];
    if (!allowed.some((path) => url.pathname === "/backend-api/codex/" + path) || request.headers.has("upgrade")) return refuse();
    headers.set("ChatGPT-Account-Id", props.codexAccount);
  }
  if (!publicGatewayProbe) headers.set(props.header, props.value);
  // The bot's own model key alone: an environment's secret for the same host goes out as the box sent it.
  if (props.openRouter !== undefined) {
    const asked = await openRouterRequest(request, url, headers, props.openRouter);
    return asked instanceof Response ? asked : fetcher(asked);
  }
  return fetcher(new Request(request, { headers, redirect: "manual" }));
}

/** One request through an allowed host's intercept: only to that host (or under its `*.`), on its own protocol. */
export async function allowFetch(request, props, fetcher = fetch) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return refuse();
  }
  if (!props || url.protocol !== `${props.protocol}:` || !hostMatches(props.host, url.hostname)) return refuse();
  return fetcher(new Request(request, { redirect: "manual" }));
}

/** Whether any secret's value appears in `env`'s values: the container must never hold one. */
export function leaksSecret(env, secrets) {
  const values = Object.values(env ?? {}).map(String);
  return secrets.some((secret) => {
    const bare = secret.value.replace(/^[A-Za-z][A-Za-z0-9-]*\s+/, "");
    return values.some((value) => value.includes(secret.value) || (bare.length >= 8 && value.includes(bare)));
  });
}
