/**
 * What a box's runs used, an answer at a time and by project (docs/decisions/observability/project-cost.md). A model's
 * answer passes through the intercept that adds the run's key, so its tokens are read there, as it goes by unchanged,
 * and told to the gateway. A run that is stopped before it writes its result is counted all the same: `run_end` had
 * nothing for one of 38 minutes (2026-12-27).
 *
 * Only Claude Code's answers are read, from the hosts it asks. The box says which helper asks, and for which project, in
 * one header (`threads.mjs` `workHeader`) that never leaves this Worker; the bot could write anything there, and would
 * only miscount itself. The daily limit stays the ledger's, charged from the run's result or from these same answers,
 * whichever is more and never both (`usage.js` `measured`).
 */

import { cacheFloor } from "../../../packages/shared/src/cacheWindow.cjs";
import { countedBody, tokenSplit } from "../../../packages/shared/src/answerUsage.cjs";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { priceIn, usageCost } from "./ledger.js";

const { modelOf } = botRunner;

export const WORK_HEADER = "x-context-work";
const MODEL_HOSTS = ["api.anthropic.com", "api.deepseek.com", "openrouter.ai"];
const WORK = /^(t-[1-9][0-9]{0,5})((?: [a-z0-9][a-z0-9-]{0,79}){0,5})$/;
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,59}$/;
/** A report the gateway didn't take is sent again after these waits, under its own key, which counts once. */
const AGAIN_MS = [1000, 5000];

/** Whether the answers of `secret`'s host are counted. */
export const isCounted = (secret) => MODEL_HOSTS.includes(secret.host) && !secret.codexAccount;

/** What the intercept needs to count `run` for `who`: ids, the model and its price. `part` is what an unnamed answer is. */
export const countOf = (who, run, part = "turn") => (typeof run?.countId !== "string" || !who ? null
  : { workspaceId: who.workspaceId, bot: who.bot, owner: who.owner, run: run.countId, part, model: run.model, price: priceIn(run), ...(cacheFloor(run.agentCacheFloor) ? { agentCacheFloor: Number(run.agentCacheFloor) } : {}) });

/** Who asked, by the box's header: a helper with its projects' folders, or the bot itself. */
export function workOf(header, count) {
  const [, thread, folders] = WORK.exec(header ?? "") ?? [];
  if (thread === undefined) return { part: count.part, run: count.run, named: [] };
  return { part: "helper", run: `${count.run}:${thread}`, named: folders.trim().split(" ").filter(Boolean) };
}

const dollars = (count, name, usage, billed) => {
  if (Number.isFinite(billed)) return billed;
  const model = modelOf(String(name).replace(/-\d{8}$/, "")) ? name : count.model;
  return usageCost(model, { input_tokens: usage.input, output_tokens: usage.output, cache_creation_input_tokens: usage.cacheWrite, cache_read_input_tokens: usage.cacheRead }, count.price).costUsd;
};

/**
 * `response` with its body read as it passes. `tell(report)` answers whether the gateway took it, and `keep` hands the bot's
 * own object its tokens. `later` keeps the Worker alive for both (`ctx.waitUntil`), so the box never waits for a count.
 */
export function counting(response, { count, header, tell, observe, cacheOnly = false, keep = async () => {}, later, log = () => {}, wait = (ms) => new Promise((done) => setTimeout(done, ms)), id = crypto.randomUUID() }) {
  if (!response.ok || response.body === null) return response;
  const work = workOf(header, count);
  const body = countedBody(response.body, async (name, usage, more) => {
    const tokens = tokenSplit(usage);
    const measure = () => observe && more.cacheMeasured && tokens.fresh + tokens.cacheWrite + tokens.cacheRead > 0
      ? observe(tokens).catch(() => log({ event: "cache_measure_failed", bot: count.bot })) : undefined;
    if (cacheOnly || name === null || !Object.values(tokens).some((each) => each > 0)) return measure();
    const { workspaceId, bot, owner } = count;
    const usd = dollars(count, name, usage, more.usd);
    const input = tokens.fresh + tokens.cacheWrite + tokens.cacheRead;
    const fields = { bot, part: work.part, projects: work.named.length, model: count.model, host: COMPANY.test(more.provider ?? "") ? more.provider : null, ...tokens, usd, billed: more.usd !== undefined, hitRate: input === 0 ? null : Math.round((tokens.cacheRead / input) * 1000) / 1000 };
    later(Promise.resolve(keep({ run: count.run, model: name, tokens })).catch(() => log({ event: "answer_unkept", bot })));
    later((async () => {
      let ok = false;
      for (let tries = 0; !ok && tries <= AGAIN_MS.length; tries += 1) {
        if (tries > 0) await wait(AGAIN_MS[tries - 1]);
        ok = await tell({ workspaceId, bot, owner, key: `use:${id}`, use: { ...work, ...tokens, microUsd: Math.ceil(usd * 1e6) } }).catch(() => false);
      }
      log({ event: "answer_use", ...fields, counted: ok });
    })());
    // Schedule both accounting writes before waiting on optional cache tracking.
    return measure();
  }, { observeCache: !!observe });
  return new Response(body, response);
}
