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

export class InjectSecrets extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props;
    const host = new URL(request.url).hostname.toLowerCase();
    // A git write over github.com reaches this handler when github.com is a secret's host, so AllowHost's write
    // invalidation never runs for it; clear the runner's cached answers and learned identities here too.
    if (host === "github.com" && !["GET", "HEAD"].includes(request.method) && props.runnerKey) {
      objectById(this.env.BOT_RUNNER_DO, props.runnerKey).invalidateGithub();
    }
    const send = () => injectFetch(request, props, props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized)
      : host === "api.github.com"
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
  fetch(request) {
    const props = this.ctx.props;
    const hostname = new URL(request.url).hostname.toLowerCase();
    const runner = ["github.com", "api.github.com"].includes(hostname)
      ? objectById(this.env.BOT_RUNNER_DO, props.runnerKey) : null;
    if (hostname === "api.github.com") return runner.githubCall(request, props);
    if (hostname === "github.com" && !["GET", "HEAD"].includes(request.method)) runner.invalidateGithub();
    return allowFetch(request, props);
  }
}
