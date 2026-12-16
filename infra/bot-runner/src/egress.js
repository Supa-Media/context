import { objectByName } from "../../../packages/shared/src/texContract/objectPlace.cjs";
/**
 * The outbound intercepts' entrypoints (`egressPlan.js`): Cloudflare routes a run's container's requests for a host to
 * one of these, with per-host `props` that live only in the intercept, in memory.
 *
 * - `InjectSecrets` `{host, header, value}`: sets the header on a request to its own host and sends it on.
 * - `AllowHost` `{host, protocol}`: sends a request to an allowed host on as it is.
 */

import { quotaDenied, codexQuotaDenied } from "./providerQuota.js";
import { WorkerEntrypoint } from "cloudflare:workers";
import { sendCodex } from "./codexTransport.js";
import { allowFetch, injectFetch } from "./egressPlan.js";

export class InjectSecrets extends WorkerEntrypoint {
  fetch(request) {
    const props = this.ctx.props;
    const send = props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized) : fetch;
    if (props.quotaWatch) return injectFetch(request, props, async authorized => {
      const response = await send(authorized);
      if (props.codexAccount ? await codexQuotaDenied(authorized, response) : quotaDenied(authorized, response)) {
        // This private callback carries no credential or request details.
        try {
          const { name, nonce } = props.quotaWatch;
          const objects = this.env.BOT_RUNNER_DO;
          await objectByName(objects, name).recordQuota(nonce);
        } catch { /* Leave the original provider response intact. */ }
      }
      return response;
    });
    return injectFetch(request, props, send);
  }
}

export class AllowHost extends WorkerEntrypoint {
  fetch(request) {
    return allowFetch(request, this.ctx.props);
  }
}
