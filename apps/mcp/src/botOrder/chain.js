/**
 * The order a bot's runs try its model providers in, read from the gateway's own chain (SUPA-359;
 * `docs/decisions/app-and-console/bot-run-order.md`). Nothing here knows the order: `providerSteps` asks the
 * function every run starts with (`botRunner/signInSteps.js` `chooseSignIn`) for its first step, rests that one, asks
 * again, and so on until it has named them all. A change to the runner's order therefore changes this list with it.
 *
 * No credential is opened. The openers handed over answer from the vault's sealed facts alone (which accounts are
 * saved, never a token), and the store is withheld, so nothing here can reach one.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { accounts as ownGoogleAccounts } from "../botRunner/agyVault.js";
import { credentialFacts } from "../botRunner/credential.js";
import { environmentSignInFacts, ownSignInPresent } from "../botRunner/environmentSignIns.js";
import { harnessOf } from "../botRunner/harnesses.js";
import { chooseSignIn } from "../botRunner/signInSteps.js";
import { vaultFor } from "../botRunner/workspaceEnvironments.js";

const { ANTIGRAVITY_SIGN_IN, CHATGPT_SIGN_IN, CLAUDE_SIGN_IN, fallbacksOf, runSettings } = botRunner;

/** A provider as people and the card's `fallbacks:` line name it, by the harness that runs it. */
export const PROVIDERS = Object.freeze([
  { id: "claude", name: "Claude", harness: "claude-code" },
  { id: "codex", name: "Codex", harness: "codex" },
  { id: "google", name: "Google", harness: "antigravity" },
]);
/** More steps than this and the chain's own rest list stops growing. */
const MAX_STEPS = 24;
const quiet = () => {};

/**
 * What is saved for the bot and its environment: `{own, shared}`, by harness. Facts only. Throws where the bot's own
 * sign-ins can't be read, as the gate then can't say either. `payer`: whose environment it is, when another member's.
 */
export async function savedLogins(store, bot, environment, payer) {
  const own = {};
  for (const { harness } of PROVIDERS) own[harness] = await ownSignInPresent(store, bot, harness);
  const shared = {};
  for (const { harness, accounts } of environment === null ? [] : await environmentSignInFacts(vaultFor(store, payer), environment)) shared[harness] = accounts;
  return {
    own,
    shared,
    claudeBilling: own["claude-code"] ? (await credentialFacts(store, bot)).billing : null,
    google: own.antigravity ? (await ownGoogleAccounts(store, bot)).map(({ meta }) => meta.antigravity) : [],
  };
}

const serves = (models, model) => Array.isArray(models) && models.some((row) => row?.id === model);

/** Stand-ins for the gate's openers: each answers whether a sign-in is there, never the sign-in. */
function openersOver({ own, shared, claudeBilling, google }) {
  const first = (harness, billing, excluded = [], fits = () => true) => {
    const found = (shared[harness] ?? []).find((each) => !excluded.includes(each.account) && fits(each));
    return found === undefined ? null : { billing, account: found.account };
  };
  return {
    ownPresent: async (_store, _bot, harness) => own[harness] === true,
    openKey: async () => (own["claude-code"] ? { billing: claudeBilling } : null),
    openChatGPT: async () => (own.codex ? { billing: CHATGPT_SIGN_IN } : null),
    openGoogle: async (_store, _bot, ref, model) => (google.some((each) => each.ref === ref && serves(each.models, model)) ? {} : null),
    openEnvironmentKey: async (_store, _environment, { excludeAccounts }) => first("claude-code", CLAUDE_SIGN_IN, excludeAccounts),
    openEnvironmentChatGPT: async (_store, _environment, _fetcher, _report, { excludeAccounts }) => first("codex", CHATGPT_SIGN_IN, excludeAccounts),
    openEnvironmentGoogle: async (_store, _environment, model, { excludeAccounts }) => first("antigravity", ANTIGRAVITY_SIGN_IN, excludeAccounts, (each) => serves(each.models, model)),
  };
}

/**
 * The providers a card with `props` tries, in order: `[{harness, uses}]`, `uses` being its sign-ins in the order they
 * are tried, `[{kind: "shared", count} | {kind: "own"}]`. A provider with nothing to sign in with is not in it.
 * Logins resting after a limit count: this is the order that is set, not who is free this minute.
 */
export async function providerSteps({ props, bot, logins, environment, env, session }) {
  const primary = runSettings(props);
  const card = { props };
  const body = { bot, codex: true, antigravity: true };
  const ready = (adapter) => !adapter.preflight || adapter.preflight({ body, session, env, cloud: true });
  const steps = [];
  while (steps.length <= MAX_STEPS) {
    const next = await chooseSignIn({
      order: [primary, ...fallbacksOf(props)], primary, primaryReady: ready(harnessOf(primary.harness)), ready,
      body: { ...body, resting: steps }, store: null, card, env, environment, openers: openersOver(logins), limitUsd: 0, log: quiet,
    });
    // With every step resting the chain starts again from its first: all of them have been named.
    if (next.refused || steps.includes(next.step)) break;
    steps.push(next.step);
  }
  const providers = [];
  for (const step of steps) {
    const [harness, slot] = step.split("/");
    let row = providers.find((each) => each.harness === harness);
    if (row === undefined) providers.push((row = { harness, uses: [] }));
    const last = row.uses.at(-1);
    if (slot === "own") row.uses.push({ kind: "own" });
    else if (last?.kind === "shared") last.count += 1;
    else row.uses.push({ kind: "shared", count: 1 });
  }
  return providers;
}
