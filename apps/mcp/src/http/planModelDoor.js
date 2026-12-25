/**
 * TEX'S CLOUD ASKING FOR A PERSON'S OWN PLAN: ALWAYS "NONE" (SUPA-367, `docs/decisions/app-and-console/bot-door.md`;
 * the wire is `texContract/planModel.cjs`).
 *
 * A Claude login saved in an environment is for use on its owner's own computer, and Tex's cloud isn't one (Dev2,
 * 2026-12-25). So this door opens no store, reads no body, looks for no login and sends nothing on. The path stays
 * because the published contract names it and a Tex that still asks must be told no rather than fail: "none" is what
 * sends its turn to our usual model.
 */

import { PLAN_HEADER } from "../../../../packages/shared/src/texContract/planModel.cjs";
import { botOfRun } from "../botRunner/texBotCard.js";
import { TEXTS_CLIENT_ID } from "../machines/reach.js";
import { hasScope, SCOPE_WRITE } from "../session.js";

/** Whether `session` may ask at all: the person's own texting grant, or a bot's own run, with write scope. */
function mayAsk(session) {
  const texting = session?.actorClientId === TEXTS_CLIENT_ID && !session.texChatId && !session.helper;
  return (texting || botOfRun(session) !== null) && hasScope(session, SCOPE_WRITE);
}

/** The one answer. `texMcpDoor.js` resolved the token first. */
export function servePlanModel(session) {
  if (!mayAsk(session)) return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json({ error: "no_plan", why: "off" }, { status: 409, headers: { [PLAN_HEADER]: "none", "Cache-Control": "no-store" } });
}
