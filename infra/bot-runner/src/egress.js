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

export class InjectSecrets extends WorkerEntrypoint {
  fetch(request) {
    const props = this.ctx.props;
    return injectFetch(request, props, props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized) : fetch);
  }
}

export class AllowHost extends WorkerEntrypoint {
  fetch(request) {
    return allowFetch(request, this.ctx.props);
  }
}
