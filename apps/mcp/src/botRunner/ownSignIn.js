/**
 * Removing a bot's own Claude sign-in, so it runs on its environment's shared ones alone (SUPA-300; Seyi, 11:59 PM ET
 * Dec 23, 2026: "lets just remove the logins from the runner, have it use the environment"). The token is erased, not
 * switched off, so it is refused while nothing else could start the bot: its environment must hold a Claude sign-in
 * that is saved by the same person and not resting.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { credentialFacts, removeClaudeSignIn } from "./credential.js";
import { environmentSignInsOn, healthyEnvironmentAccounts } from "./environmentSignIns.js";

const { validName } = botEnvironment;
const { CLAUDE_SIGN_IN } = botRunner;

/** Whether the bot has a Claude sign-in of its own, rather than an API key or nothing. */
export async function claudeConnected(store, bot) {
  const { saved, billing } = await credentialFacts(store, bot);
  return saved && billing === CLAUDE_SIGN_IN;
}

/** `{ok, removed}`, or `{error}` with nothing removed. `props` is the bot's card, whose person the caller checked. */
export async function disconnectClaude(store, env, { bot, props }) {
  // Read the name as a run does (trimmed, lower-case), so "Web" finds the same environment as "web".
  const name = typeof props?.environment === "string" ? props.environment.trim().toLowerCase() : null;
  const environment = validName(name) ? name : null;
  const shared = environment !== null && environmentSignInsOn(env) ? await healthyEnvironmentAccounts(store, environment, "claude-code") : 0;
  if (shared === 0) return { error: "Nothing was removed: this bot's environment has no Claude sign-in ready to take over. Save one there first." };
  const removed = await removeClaudeSignIn(store, bot);
  return { ok: true, removed: removed > 0 };
}
