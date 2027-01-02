/**
 * The two doors to a bot's run order (`order.js`): the app's `POST /app/bots/run` and an agent's
 * `manage set_area { bot_run }`. Each takes the asks that are its own and hands every other one to the runner's
 * handler unread, so the two operations sit beside the runner's without a change to its files.
 */

import { handleBotRun } from "../botRunner/appRoute.js";
import { toolBotRun } from "../botRunner/mcpAct.js";
import { json } from "../http/responses.js";
import { toolError, toolText } from "../tools/results.js";
import { BOTS_OFF } from "../botRunner/botsOff.js";
import { isOrderAsk, orderAct } from "./order.js";

const MAX_BODY_BYTES = 4096;
const SHAPE =
  'bot_run takes { op: "order", bot, environment? } or { op: "order-save", bot, backups: ["codex", "google"], revision }, with the revision order gave. backups are the providers after the main one (claude, codex, google), in order; an empty list means no backup.';

/** The order ask in the app's request, or null for any other body, which the runner's handler then reads itself. */
async function orderAskIn(request) {
  if (request.method !== "POST") return null;
  try {
    const bytes = new Uint8Array(await request.clone().arrayBuffer());
    if (bytes.byteLength > MAX_BODY_BYTES) return null;
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return isOrderAsk(body) ? body : null;
  } catch {
    return null;
  }
}

/** Serves `POST /app/bots/run`. */
export async function handleBotRunDoor(request, store, session, env) {
  const ask = await orderAskIn(request);
  if (ask === null) return handleBotRun(request, store, session, env);
  const [body, status] = await orderAct(ask, store, session, env, { consoleDoor: true });
  return json(body, status);
}

/** The answer to `bot_run` for `session`. */
export async function toolBotRunDoor(store, raw, session) {
  if (!isOrderAsk(raw) || session === null || session === undefined) return toolBotRun(store, raw, session);
  const [body, status] = await orderAct(raw, store, session, store?.env ?? {});
  if (status === 200) return toolText(JSON.stringify(body.on === false ? { on: false, next: body.off === true ? BOTS_OFF : "The bot runner isn't on in this deployment." } : { ...body, ...nextOf(raw, body) }));
  if (body.error === "invalid_request") return toolError(`invalid: ${SHAPE}`);
  return toolError(`refused: ${body.error === "forbidden" ? "this connection can't change how the bot runs" : body.message}`);
}

/** What the agent does next with the person: a first save moves whose plan pays, so they hear it before, not after. */
function nextOf(ask, body) {
  if (ask.op === "order-save") return { next: "Saved. The bot's next run follows this order." };
  if (body.mine !== true || body.sharing || body.sharedLogins === 0) return {};
  const lost = body.drops.map((each) => each.name).join(" and ");
  const drops = lost === "" ? "" : ` The save also takes ${lost} off its backups: no login${body.environment === null ? "" : ` in ${body.environment}`}.`;
  return { next: `This bot doesn't use the shared logins first yet. Before order-save, tell its person: if you switch, this bot will use the shared logins first, and its work will count against their plans.${drops}` };
}
