/**
 * Two lists of routes `http.ts` registers together: the agent's chat commands with the Tex page's, on the turn's own
 * grant, and the texting Worker's group settings, behind its secret like every `/agent-texts/*` route.
 */

import { gatewayTexChatHomeHandler } from "./texChatHome";
import { gatewayTexLabAllChatsHandler, gatewayTexLabDeveloperHandler, gatewayTexLabReachHandler } from "./texLabReach";
import { gatewayTexPageGuestsHandler, gatewayTexPageHandler, gatewayTexPageSettingsHandler } from "./texPage";
import { gatewayTexCommandHandler as texCommandHandler } from "./texCommand";
import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { groupKeyOf } from "../../textGroups";
import { serviceOfGroupId } from "../../textGroupNames";
import { badRequest, json, stringField } from "../gatewayAuth";

/** Longest Sendblue or WhatsApp group id taken, as the engagement route. */
const MAX_CHAT = 200;

/** `POST /gateway/tex/command`: the agent's chat commands, on the turn's own grant (`texCommand.ts`). */
export { gatewayTexCommandHandler } from "./texCommand";

/** Routes registered together in `http.ts`: the agent's chat commands, and the Tex page's two (`texPage.ts`). */
export const TEX_ROUTES = [
  ["/gateway/tex/command", texCommandHandler],
  ["/gateway/tex/page", gatewayTexPageHandler],
  ["/gateway/tex/page/settings", gatewayTexPageSettingsHandler],
  ["/gateway/tex/page/guests", gatewayTexPageGuestsHandler],
  ["/gateway/tex/chat-home", gatewayTexChatHomeHandler],
  ["/gateway/tex/lab-reach", gatewayTexLabReachHandler],
  ["/gateway/tex/lab-developer", gatewayTexLabDeveloperHandler],
  ["/gateway/tex/lab-all-chats", gatewayTexLabAllChatsHandler],
] as const;

/** `POST /agent-texts/group/name` `{ line, groupId, name }` → `{ ok }`: the chat's name for its home in the app (`textGroupNames.ts`). */
export async function agentTextsGroupNameHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const line = stringField(body, "line");
  const groupId = stringField(body, "groupId");
  const name = typeof body.name === "string" ? body.name : undefined;
  if (line === null || groupId === null || groupId.length > MAX_CHAT || (body.name !== undefined && name === undefined) || (name?.length ?? 0) > 2_000) return badRequest();
  return json(
    await ctx.runMutation(internal.functions.textGroupNames.setChatName, { groupKey: await groupKeyOf(line, groupId), name, service: serviceOfGroupId(groupId) }),
  );
}

/** The texting Worker's group settings routes, registered together in `http.ts`. */
export const AGENT_GROUP_ROUTES = [
  ["/agent-texts/group/name", agentTextsGroupNameHandler],
] as const;
