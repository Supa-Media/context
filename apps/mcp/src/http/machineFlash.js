/** A server runs the CLI. Only the gateway selects, pays and contacts the model. */
import { openCredential } from "../botRunner/credential.js";
import { OPENROUTER_MODEL, OPENROUTER_HOST, OPENROUTER_PRICE, openRouterRequest } from "../../../../infra/bot-runner/src/openRouter.js";

export async function machineFlash({ store, run, url, body, signal, fetcher, credential = openCredential }) {
  const auth = await credential(store, run.bot);
  if (!auth || !["openrouter-key", "deepseek-key"].includes(run.flash) || auth.billing !== run.flash || !/^sk-or-/.test(auth.token)) return null;
  const target = new URL(`https://${OPENROUTER_HOST}/api${url.pathname}`);
  const headers = new Headers({ "content-type": "application/json", "anthropic-version": "2023-06-01", "accept-encoding": "identity" });
  const incoming = new Request(target, { method: "POST", body, signal });
  const prepared = await openRouterRequest(incoming, target, headers);
  if (prepared instanceof Response) return { response: prepared, secrets: [], kind: "openrouter" };
  prepared.headers.set("authorization", "Bearer " + auth.token);
  const response = await fetcher(prepared.url, { method: "POST", headers: prepared.headers, body: await prepared.arrayBuffer(), redirect: "manual", signal });
  return { response, secrets: [auth.token], kind: "openrouter" };
}

/** Charge the provider's reported amount, otherwise use the more expensive pinned offer. */
export function flashCost(tokens, more, observed) {
  const p = OPENROUTER_PRICE;
  const billed = Number.isFinite(more.usd) && more.usd > 0;
  const usd = billed ? more.usd : (tokens.fresh * p.inPerM + tokens.cacheRead * p.cachePerM + tokens.cacheWrite * p.cacheWritePerM + tokens.output * p.outPerM) / 1e6;
  const host = /^(pareto( inference|-inference)?|coreweave)(\/fp8)?$/i.test(more.provider ?? "") ? more.provider : null;
  const modelCheck = observed == null ? "missing" : observed === OPENROUTER_MODEL || observed === "deepseek-flash" ? "confirmed" : "different";
  return { usd, billed, host, modelCheck };
}
