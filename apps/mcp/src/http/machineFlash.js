/** A server runs the CLI. Only the gateway selects, pays and contacts the model. */
import { credentialShaped } from "../botRunner/credential.js";
import { checkedSecret } from "../vault/entries.js";
import { OPENROUTER_MODEL, OPENROUTER_HOST, OPENROUTER_PRICE, openRouterRequest } from "../../../../infra/bot-runner/src/openRouter.js";

export async function machineFlash({ store, run, url, body, signal, fetcher }) {
  const { workspaceId, userId } = store.actor;
  if (!userId || !["openrouter-key", "deepseek-key"].includes(run.flash)) return null;
  const secret = await checkedSecret(store, store.encryptionKey, workspaceId, run.flashEntry,
    (meta) => meta?.createdBy === userId && meta.runner?.bot === run.bot && meta.runner.billing === run.flash);
  const token = secret?.runner?.token;
  if (!credentialShaped(token) || !/^sk-or-/.test(token)) return null;
  const target = new URL(`https://${OPENROUTER_HOST}/api${url.pathname}`);
  const headers = new Headers({ "content-type": "application/json", "anthropic-version": "2023-06-01", "accept-encoding": "identity" });
  const incoming = new Request(target, { method: "POST", body, signal });
  const prepared = await openRouterRequest(incoming, target, headers);
  if (prepared instanceof Response) return { response: prepared, secrets: [], kind: "openrouter" };
  prepared.headers.set("authorization", "Bearer " + token);
  const response = await fetcher(prepared.url, { method: "POST", headers: prepared.headers, body: await prepared.arrayBuffer(), redirect: "manual", signal });
  return { response, secrets: [token], kind: "openrouter" };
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
