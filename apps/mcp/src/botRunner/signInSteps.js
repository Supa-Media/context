/**
 * Which sign-in a run starts on (SUPA-300; Seyi, Dec 23, 2026: "as many backups as we have accounts"). A bot has a
 * chain of them, tried in order. A card with a `fallbacks:` list uses its environment's logins (Seyi, 11:59 PM ET
 * Dec 23, 2026: "lets just remove the logins from the runner, have it use the environment"):
 *
 * 1. each account its environment holds for its card's harness;
 * 2. the bot's own sign-in for it, while one is still saved;
 * 3. the same two for every harness in the list, in the card's order.
 *
 * A card without the list is as before (`sharesAccounts`): the bot's own sign-in, or its environment's when it has none.
 * There, an own one that does not open, has expired or pays the wrong way is never stood in for.
 *
 * Each is a step, named `<harness>/own` or `<harness>/<account slot>`: never a token or a provider's account id. The
 * runner rests a step by itself after a limit or a failed run and names the resting ones on the next start
 * (`infra/bot-runner/src/fallback.js`), so a run moves down the chain and goes back to the first when its rest ends.
 * When every step rests, the chain is tried again as if none did, so rests never leave a bot without a run. The accounts
 * are the environment's own person's (`environmentStore`, `workspaceEnvironments.js`); the bot's own sign-in is only ever its person's.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { openEnvironmentOpenRouter } from "./environmentOpenRouter.js";
import { healthyEnvironmentAccounts, validAccount } from "./environmentSignIns.js";
import { harnessOf } from "./harnesses.js";

const { sharesAccounts } = botRunner;
const OWN = "own";
const ENVIRONMENT = "environment";
const MAX_RESTING = 24;

/** `{harness, account}` of a step's name (`account` is null for the bot's own sign-in), or null. */
export function stepOf(name) {
  const [harness, slot, ...rest] = typeof name === "string" ? name.split("/") : [];
  if (rest.length > 0 || harnessOf(harness ?? null) === null || !validAccount(slot)) return null;
  return { harness, account: slot === OWN ? null : slot };
}

/** What rests, from the runner's list: own sign-ins by harness, and accounts for each harness. Anything else is ignored. */
function restsOf(list) {
  const steps = (Array.isArray(list) ? list.slice(0, MAX_RESTING) : []).map(stepOf).filter(Boolean);
  return {
    any: steps.length > 0,
    own: (harness) => steps.some((step) => step.harness === harness && step.account === null),
    accounts: (harness) => steps.filter((step) => step.harness === harness && step.account !== null).map((step) => step.account),
  };
}

/**
 * `{settings, adapter, credential, signIn, step, more}` for the first step that opens, or `{refused: {reason, extra}}`.
 * `order` is the harnesses' settings in the order to try; `environment` its name, or null when its sign-ins are off;
 * `body.resting` the steps to pass over, and `body.step` the one step a going run renews. `more` says whether another
 * step that is not resting comes after this one.
 */
export async function chooseSignIn({ order, primary, primaryReady, ready, body, store, card, env, fetcher, environment, environmentStore = store, openers, limitUsd, log, prefer = null }) {
  const { openKey, openGoogle, openChatGPT, ownPresent, openEnvironmentKey, openEnvironmentChatGPT, openEnvironmentGoogle } = openers;
  const pinned = body.step === undefined ? null : stepOf(body.step);
  if (body.step !== undefined && pinned === null) return { refused: { reason: "no key", extra: { limitUsd } } };
  const shares = sharesAccounts(card.props);
  const steps = pinned === null ? order : order.filter((each) => each.harness === pinned.harness);
  const usable = (each) => {
    const tried = harnessOf(each.harness);
    return (each === primary ? primaryReady : ready(tried)) && (!tried.eligible || tried.eligible({ body }));
  };
  // A vault that could not say counts as "it has one".
  const hasOwn = (each) => Promise.resolve().then(() => ownPresent(store, body.bot, each.harness)).catch(() => true);
  const places = shares ? [ENVIRONMENT, OWN] : [OWN, ENVIRONMENT];
  // A usage plan that names the bot's own sign-in puts it ahead of the environment's for that harness (SUPA-240).
  const placesFor = (each) => (prefer?.harness === each.harness && prefer.account === OWN ? [OWN, ENVIRONMENT] : places);
  const chain = steps.flatMap((each) => placesFor(each).map((place) => ({ each, place })))
    .filter(({ place }) => pinned === null || (place === OWN) === (pinned.account === null));
  /** Whether `each` may use its environment's accounts: its card shares them, or the bot has no sign-in of its own. */
  const mayShare = async (each) => each.billing === "openrouter-key"
    ? environment !== null && (environmentStore === store || card.props.runs_on === "cloudflare") && (!pinned || pinned.account === "openrouter")
    : environment !== null && Boolean(harnessOf(each.harness).environmentCredential) && (shares || pinned !== null || (await hasOwn(each)) === false);

  /** Whether a later step could still take the run; one that can't be read counts as no. */
  const canTake = async ({ each, place }, rests) => {
    if (!usable(each)) return false;
    if (place === OWN) return !rests.own(each.harness) && (await hasOwn(each));
    if (each.billing === "openrouter-key" || !(await mayShare(each))) return false;
    return (await healthyEnvironmentAccounts(environmentStore, environment, each.harness, { model: each.model, excludeAccounts: rests.accounts(each.harness) }).catch(() => 0)) > 0;
  };

  const open = async ({ each, place }, rests) => {
    const tried = harnessOf(each.harness);
    if (place === OWN) return tried.credential({ openKey, openGoogle, openChatGPT, store, bot: body.bot, card, settings: each, env, fetcher });
    if (each.billing === "openrouter-key") {
      if (!pinned && rests.accounts(each.harness).includes("openrouter")) return null;
      return openEnvironmentOpenRouter(store, environment, body.bot, environmentStore.actor.userId).catch(() => null);
    }
    const preferred = prefer?.harness === each.harness && prefer.account !== OWN ? { prefer: prefer.account } : {};
    const accounts = pinned === null ? { excludeAccounts: rests.accounts(each.harness), ...preferred } : { account: pinned.account };
    return Promise.resolve()
      .then(() => tried.environmentCredential({ openEnvironmentKey, openEnvironmentChatGPT, openEnvironmentGoogle, store: environmentStore, environment, bot: body.bot, settings: each, env, fetcher, accounts }))
      .catch(() => null);
  };

  const attempt = async (rests) => {
    let refused = null;
    const refuse = (reason, extra = {}) => { refused ??= { reason, extra }; };
    // Nothing could start: the card's own harness's reason is the one its person sees.
    if (!primaryReady) refuse(harnessOf(primary.harness).unavailable);
    for (const [index, link] of chain.entries()) {
      const { each, place } = link;
      const tried = harnessOf(each.harness);
      if (!usable(each)) { refuse(tried.unavailable); continue; }
      if (place === OWN ? pinned === null && rests.own(each.harness) : !(await mayShare(each))) continue;
      const authLog = (outcome, reason) => log({ event: "run_stage", worker: "gateway", harness: each.harness, stage: "authenticate", outcome, reason });
      authLog("started", place === OWN ? "opening_credential" : "opening_environment_credential");
      let opened;
      try {
        opened = await open(link, rests);
      } catch (error) {
        authLog("failed", "credential_error");
        if (steps.length === 1 && !shares) throw error;
        refuse(tried.unavailable ?? "no key", { limitUsd });
        continue;
      }
      if (!opened || opened.billing !== each.billing) {
        authLog("failed", opened ? "billing_mismatch" : "credential_unavailable");
        refuse(opened ? "no key" : tried.unavailable ?? "no key", { limitUsd });
        continue;
      }
      authLog("ok", place === OWN ? "credential_opened" : "environment_credential_opened");
      let more = place === ENVIRONMENT && opened.hasOtherHealthy === true;
      for (const later of pinned === null ? chain.slice(index + 1) : []) {
        // A matching per-bot key and the environment's paid key are mutually exclusive.
        if (each.billing === "openrouter-key" && later.each === each) continue;
        more ||= await canTake(later, rests);
      }
      // A paid key needs a renewal step but is never rested as a Claude account.
      const slot = place === OWN ? OWN : each.billing === "openrouter-key" ? "openrouter" : opened.account;
      return { settings: each, adapter: tried, credential: opened, signIn: place, step: `${each.harness}/${slot}`, more: pinned === null && more };
    }
    return { refused: refused ?? { reason: "no key", extra: { limitUsd } } };
  };

  const rests = restsOf(body.resting);
  const first = await attempt(rests);
  if (!first.refused || !rests.any || pinned !== null) return first;
  const again = await attempt(restsOf([]));
  // Every step rests: this one is the last resort, with nothing better to move to.
  return again.refused ? again : { ...again, more: false };
}
