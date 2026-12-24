/**
 * `POST /runner/state` `{workspaceId, bot, owner, health?, work?}` → `{ok}`: how a bot is doing, from its runner
 * (`infra/bot-runner/src/botState.js`), handed to the workspace's object, which keeps it beside the bot's card
 * (`workspaceStore/botStates.js`). No grant is made, and no note or file list is read or written.
 *
 * The object checks the bot and its owner against the card. The answer is `ok` either way, so a runner learns nothing
 * of which bots or notes there are, and does not go on asking for a bot whose card is gone.
 */

import botSign from "../../../../packages/shared/src/botSign.cjs";
import { json } from "../http/responses.js";
import { workspaceClient } from "../workspaceStore/api.js";

export const RUNNER_STATE_PATH = "/runner/state";
/** Twenty threads, each with its note's path and a step. */
export const MAX_STATE_BODY_BYTES = 24576;

export async function keepState(body, env, { openWorkspace = workspaceClient } = {}) {
  const health = body.health === undefined ? undefined : botSign.readHealth(body.health);
  const work = body.work === undefined ? undefined : botSign.readWork(body.work);
  if (health === null || work === null || (health === undefined && work === undefined)) return json({ error: "invalid_request" }, 400);
  const answer = await openWorkspace(env, body.workspaceId)
    ?.botState({ bot: body.bot, owner: body.owner, ...(health === undefined ? {} : { health }), ...(work === undefined ? {} : { work }) })
    .catch(() => null);
  return answer?.ok === true ? json({ ok: true }) : json({ error: "unavailable" }, 503);
}
