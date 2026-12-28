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
import { counting, WORK_HEADER } from "./answerCount.js";
import { objectOf } from "./objectPlace.js";
import { allowFetch, injectFetch } from "./egressPlan.js";

export class InjectSecrets extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props;
    const response = await injectFetch(request, props, props.codexAccount && props.host === "chatgpt.com"
      ? (authorized) => sendCodex(this.env, authorized) : fetch);
    if (!props.count) return response;
    return counting(response, {
      count: props.count, header: request.headers.get(WORK_HEADER), later: (work) => this.ctx.waitUntil(work), log: (fields) => console.log(JSON.stringify({ worker: "bot-runner", ...fields })),
      // A box of helpers for a bot on Tex tells its own object what it spent (`texHelpers.js` `charged`).
      ...(props.count.part === "turn" ? { keep: async (answer) => await objectOf(this.env, `${props.count.workspaceId}:${props.count.bot}`).answered(answer) } : {}),
      tell: async (report) => (await (await this.env.GATEWAY.fetch(new Request("https://gateway/runner/use", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(report) }))).json()).ok === true,
    });
  }
}

export class AllowHost extends WorkerEntrypoint {
  fetch(request) {
    return allowFetch(request, this.ctx.props);
  }
}
