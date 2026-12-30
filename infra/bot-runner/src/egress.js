/**
 * The outbound intercepts' entrypoints (`egressPlan.js`): Cloudflare routes a run's container's requests for a host to
 * one of these, with per-host `props` that live only in the intercept, in memory.
 *
 * - `InjectSecrets` `{host, header, value, count?}`: sets the header on a request to its own host and sends it on. With
 *   `count`, what a model's answer used is counted as it passes (`answerCount.js`).
 * - `AllowHost` `{host, protocol}`: sends a request to an allowed host on as it is.
 */

import { WorkerEntrypoint } from "cloudflare:workers";
import { sendCodex } from "./codexTransport.js";
import { guarded } from "./boxCache.js";
import { objectOf } from "./objectPlace.js";
import { allowFetch, injectFetch } from "./egressPlan.js";
import { objectById } from "../../../apps/mcp/src/objectPlace.js";
import botEnvironment from "../../../packages/shared/src/botEnvironment.cjs";

const { hostMatches } = botEnvironment;

/**
 * Clears the runner's cached GitHub answers before a github.com write goes out. The write waits for the clear, so a
 * later read cannot see pre-write answers; a failed clear is logged and never blocks the write itself.
 */
async function invalidateRunner(env, runnerKey) {
  if (!runnerKey) return;
  try {
    await objectById(env.BOT_RUNNER_DO, runnerKey).invalidateGithub();
  } catch (error) {
    console.log(JSON.stringify({ worker: "bot-runner", event: "github_invalidate_failed", error: String(error?.message ?? error) }));
  }
}

// `injectFetch`/`allowFetch` accept a single trailing dot on a host, so route and invalidate on the same normalized host.
const hostOf = (url) => new URL(url).hostname.toLowerCase().replace(/\.$/, "");

export class InjectSecrets extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props;
    const host = hostOf(request.url);
    // A git write over github.com reaches this handler when github.com is a secret's host, so AllowHost's write
    // invalidation never runs for it; clear the runner's cached answers and learned identities here too.
    if (host === "github.com" && !["GET", "HEAD"].includes(request.method)) {
      await invalidateRunner(this.env, props.runnerKey);
    }
    const send = () => injectFetch(request, props, props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized)
      : host === "api.github.com" && props.runnerKey
        ? (authorized) => objectById(this.env.BOT_RUNNER_DO, props.runnerKey).githubCall(authorized, props)
        : fetch);
    return guarded(request, props, name => objectOf(this.env, name), send, {
      later: (work) => this.ctx.waitUntil(work), log: (fields) => console.log(JSON.stringify({ worker: "bot-runner", ...fields })),
      // A box of helpers for a bot on Tex tells its own object what it spent (`texHelpers.js` `charged`).
      ...(props.count?.part === "turn" ? { keep: async (answer) => await objectOf(this.env, `${props.count.workspaceId}:${props.count.bot}`).answered(answer) } : {}),
      tell: async (report) => (await (await this.env.GATEWAY.fetch(new Request("https://gateway/runner/use", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(report) }))).json()).ok === true,
    });
  }
}

export class AllowHost extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props;
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return allowFetch(request, props);
    }
    const hostname = hostOf(request.url);
    // The URL comes from the container's Host header: validate it against this intercept's own host and protocol
    // exactly as allowFetch does before routing to the runner or clearing cached answers.
    if (!props || url.protocol !== `${props.protocol}:` || !hostMatches(props.host, hostname)) return allowFetch(request, props);
    if (hostname === "api.github.com" && props.runnerKey) {
      const forwarded = new Request(request, { redirect: "manual" });
      return objectById(this.env.BOT_RUNNER_DO, props.runnerKey).githubCall(forwarded, { ...props, tokenless: true });
    }
    if (hostname === "github.com" && !["GET", "HEAD"].includes(request.method)) await invalidateRunner(this.env, props.runnerKey);
    return allowFetch(request, props);
  }
}
