/**
 * An environment another person of the workspace keeps (docs/decisions/app-and-console/workspace-environments.md): a
 * card's `environment: ada/bot-dev` runs the bot in Ada's `bot-dev`, with the logins Ada saved for it.
 *
 * The bot's person must be able to read the environment's note, and Ada must be a member of this same workspace now, as
 * its object says. Nothing else opens: only entries Ada saved, for that one environment, in this workspace's vault, and
 * never Ada's own bots' sign-ins, other environments or other keys.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import { call } from "../machines/jobCalls.js";

const { environmentOwnerOf } = botEnvironment;

/**
 * `environment` as the card at `cardPath` names it: with `{owner, payer}` where it is another person's, `payer` the account
 * whose logins it uses. Null when that person isn't a member here. Throws when that can't be told, which is never a yes.
 */
export async function withPayer(environment, cardPath, named, { env, store, callWorkspace = call }) {
  const owner = environmentOwnerOf(cardPath, named);
  if (owner === null) return environment;
  const answer = await callWorkspace(env, store.actor.workspaceId, "ws.machine.logins", { act: "whose", handle: owner });
  if (answer?.ok !== true) throw new Error("environment owner unread");
  if (typeof answer.userId !== "string" || answer.userId === "") return null;
  // One's own, named in full or by a former username.
  return answer.userId === store.actor.userId ? environment : { ...environment, owner, payer: answer.userId };
}

/** How the environment is told apart from one of the same name in another person's folder. */
export const keyOf = (environment) => (environment === null ? null : environment.payer === undefined ? environment.name : `${environment.owner}/${environment.name}`);

/**
 * `store` for the vault's functions of one environment (`environmentSignIns.js`, `networkSecrets.js`), which open what
 * `store.actor.userId` saved: the environment's payer. For those functions alone, never for a note, a grant or a bot's own
 * sign-in.
 */
export const vaultFor = (store, payer) => (typeof payer === "string" && payer !== "" ? Object.assign(Object.create(store), { actor: { ...store.actor, userId: payer } }) : store);
