/**
 * `manage set_area { bot_run }`: the bot panel's Run and Spend through the MCP door (`projects/bot-runner`, SUPA-208;
 * agent-first, Dev 2026-12-11: "we really need to be ai native"). The same asks as the app's `/app/bots/run`, through
 * the same `runAct`, so the two cannot drift.
 *
 * - `{op: "status", bot}`: today's spend, limit raise, runs, and whether a key or Claude sign-in is saved.
 * - `{op: "raise", bot}`: today's limit goes up by one step, until midnight ET.
 * - `{op: "reset", bot}`: drops the bot's kept workspace (`~/work` and its session history); its next run starts fresh.
 * - `{op: "login-start", bot}`: starts `claude setup-token`; answers the sign-in link to hand the person.
 * - `{op: "login-finish", bot, loginId, code}`: the code Claude showed the person; the token is sealed in the vault.
 * - `{op: "key", bot}`: answers a link to the bot's own page, where the person pastes the API key in its Keys row.
 *   A key is never taken here: it would pass through the model (Dev, 2026-12-11: "it should give you a link where
 *   you can paste the API key into"). A `secret` is refused, not ignored, so an agent learns not to ask for one.
 *
 * The run settings (runs on, harness, model, billing, plan, daily limit) are lines on the bot's card, which `write`
 * already changes.
 */

import noteAppLink from "../../../../packages/shared/src/noteAppLink.cjs";
import { hasScope, SCOPE_READ } from "../session.js";
import { toolError, toolText } from "../tools/results.js";
import { askOfBody, runAct, runnerOn } from "./appRoute.js";
import { runnerCard } from "./cards.js";

const { noteLinkUrl } = noteAppLink;

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHAPE = 'bot_run takes { op: "status" | "raise" | "reset" | "key" | "login-start" | "login-finish", bot: "<bot mail name>" }, with loginId and code for login-finish.';

/** The answer to `bot_run` for `session` (the routed caller's), on `store`. */
export async function toolBotRun(store, raw, session) {
  if (session === null || session === undefined) return toolError("bot_run can't be used on this connection.");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return toolError(`invalid: ${SHAPE}`);
  if ("secret" in raw) {
    return toolError('refused: a key never goes through an agent. Call bot_run { op: "key", bot } for a link, and give the person that link to paste the key in.');
  }
  if (raw.op === "key") return await keyLink(store, raw, session);
  const ask = askOfBody(raw);
  if (ask === null) return toolError(`invalid: ${SHAPE}`);
  const [body, status] = await runAct(ask, store, session, store?.env ?? {});
  if (status !== 200) return toolError(`${body.error === "forbidden" ? "refused: this connection can't change how the bot runs" : `refused: ${body.message ?? "not done"}`}`);
  return toolText(JSON.stringify(answerOf(ask.op, body)));
}

/** What the agent is told beside each answer, so it does the next step with the person. */
function answerOf(op, body) {
  if (body.on === false) return { on: false, next: "The bot runner isn't on in this deployment." };
  if (op === "login-start") {
    return { ...body, next: "Give the person url. They sign in to Claude there and copy the code it shows; pass that code back with login-finish and this loginId." };
  }
  if (op === "reset") return { ...body, next: "The bot's next run starts fresh: its kept workspace is gone." };
  if (op === "login-finish") return { ...body, next: "The Claude sign-in is saved for this bot. Nobody saw the token." };
  return body;
}

async function keyLink(store, raw, session) {
  const extra = Object.keys(raw).filter((key) => key !== "op" && key !== "bot");
  if (extra.length > 0 || typeof raw.bot !== "string" || !BOT.test(raw.bot)) return toolError(`invalid: ${SHAPE}`);
  if (!hasScope(session, SCOPE_READ)) return toolError("refused: this connection can't change how the bot runs");
  if (!runnerOn(store?.env)) return toolText(JSON.stringify(answerOf("key", { on: false })));
  const card = await runnerCard(store, raw.bot).catch(() => null);
  if (card === null) return toolError(`refused: no bot card is ${raw.bot}. Add the bot first.`);
  if (!card.mine) return toolError("refused: only the bot's own person changes how it runs.");
  const origin = typeof store?.appOrigin === "string" ? store.appOrigin : null;
  const slug = typeof session.workspaceSlug === "string" ? session.workspaceSlug : "";
  const page = card.path.replace(/\/[^/]+$/, "");
  if (origin === null || slug === "" || page === card.path) {
    return toolText(JSON.stringify({ next: `Tell the person to open ${card.name} on the Bots page in Context and paste the key in its Keys row.` }));
  }
  return toolText(JSON.stringify({ link: noteLinkUrl(origin, slug, page), next: `Give the person link: it opens ${card.name}'s page, where they paste the key in its Keys row. Never ask them to paste it to you.` }));
}
