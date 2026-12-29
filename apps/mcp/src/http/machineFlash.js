/** A server runs the CLI. Only the gateway selects, pays and contacts the model. */
import { environmentPays } from "../botRunner/environmentOpenRouter.js";
import { environmentSignInsOn } from "../botRunner/environmentSignIns.js";
import { credentialShaped } from "../botRunner/credential.js";
import { checkedSecret } from "../vault/entries.js";
import { OPENROUTER_MODEL, OPENROUTER_HOST, OPENROUTER_PRICE, openRouterRequest } from "../../../../infra/bot-runner/src/openRouter.js";

export async function machineFlash({ store, run, env, url, body, signal, fetcher }) {
  const { workspaceId, userId } = store.actor;
  if (!userId || !["openrouter-key", "deepseek-key"].includes(run.flash)) return null;
  const secret = await checkedSecret(store, store.encryptionKey, workspaceId, run.flashEntry,
    (meta) => (meta?.createdBy === userId && meta.runner?.bot === run.bot && meta.runner.billing === run.flash)
      || (run.flash === "openrouter-key" && !run.payer && environmentSignInsOn(env) && environmentPays(meta, userId, run.environment)));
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

/** Bound workspace waits. A timeout never authorizes another provider call. */
export async function within(task, ms) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(task), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Workspace confirmation timed out")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** One immutable ledger operation for the whole request, including lost acknowledgements. */
export function flashOperation({ ledger, live, now, deadline, signal, timeout }) {
  const check = (f) => within(f, timeout);
  let dispatched = false;
  let settled = false;
  let pending;
  const allowed = async () => {
    if (signal.aborted || now() >= deadline || !(await check(live)) || signal.aborted || now() >= deadline) {
      throw new Error("Run no longer approved");
    }
  };
  const uncertain = () => {
    if (!dispatched || settled) return;
    // Pending is itself a durable stop if this update cannot be confirmed.
    pending ??= check(() => ledger.ambiguous()).catch(() => {});
    return pending;
  };
  return {
    allowed, uncertain,
    async dispatch(send, refused) {
      await allowed();
      let accepted;
      try {
        accepted = await check(() => ledger.begin());
      } catch (error) {
        // A lost receipt could be a duplicate. Never cancel someone else's dispatch.
        if (error?.code === "charge_unconfirmed") throw error;
        throw Object.assign(new Error("Admission not confirmed"), { code: "admission_failed" });
      }
      if (!accepted) return refused;
      try {
        await allowed();
      } catch (error) {
        await check(() => ledger.cancel()).catch(() => {});
        throw error;
      }
      dispatched = true;
      try {
        const response = await send();
        if (!response.ok) await uncertain();
        return response;
      } catch (error) {
        await uncertain();
        throw error;
      }
    },
    async settle(usd, tokens) {
      const write = () => check(() => ledger.settle(usd, tokens));
      try {
        await write();
      } catch {
        try { await write(); } catch {
          await uncertain();
          throw new Error("OpenRouter spend unconfirmed");
        }
      }
      settled = true;
    },
  };
}
