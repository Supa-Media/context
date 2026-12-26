/**
 * The outbound intercepts' entrypoints (`egressPlan.js`): Cloudflare routes a run's container's requests for a host to
 * one of these, with per-host `props` that live only in the intercept, in memory.
 *
 * - `InjectSecrets` `{host, header, value}`: sets the header on a request to its own host and sends it on.
 * - `AllowHost` `{host, protocol}`: sends a request to an allowed host on as it is.
 */

import { WorkerEntrypoint } from "cloudflare:workers";
import { sendCodex } from "./codexTransport.js";
import { allowFetch, injectFetch } from "./egressPlan.js";
import { objectById } from "../../../apps/mcp/src/objectPlace.js";

export class InjectSecrets extends WorkerEntrypoint {
  fetch(request) {
    const props = this.ctx.props;
    const upstream = props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized)
      : new URL(request.url).hostname.toLowerCase() === "api.github.com" ? (authorized) => objectById(this.env.BOT_RUNNER_DO, props.runnerKey).githubCall(authorized, props) : fetch;
    return injectFetch(request, props, upstream);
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
