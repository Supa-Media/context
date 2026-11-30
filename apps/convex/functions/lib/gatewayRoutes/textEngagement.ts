/**
 * A group chat's chosen speak-up style (`POST /agent-texts/group/engagement`), set from the texting Worker behind
 * `AGENT_WORKER_SECRET`, like the rest of `/agent-texts/*`. The chat is named by `line` and `groupId`, hashed as
 * `/agent-texts/group` hashes them.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { ENGAGEMENT_STYLES, groupKeyOf, type Engagement } from "../../textGroups";
import { badRequest, json, stringField } from "../gatewayAuth";

/** Sendblue's group ids are uuids; anything much longer is not one (as `/agent-texts/group`). */
const MAX_CHAT = 200;

/** `{ line, groupId, style, setBy }` → `{ ok: true }`, or `{ ok: false }` for a chat Tex has no row for. */
export async function agentTextsGroupEngagementHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const line = stringField(body, "line");
  const groupId = stringField(body, "groupId");
  const setBy = stringField(body, "setBy");
  const style = body.style;
  if (line === null || groupId === null || groupId.length > MAX_CHAT || setBy === null || setBy.length > 320) return badRequest();
  if (typeof style !== "string" || !(ENGAGEMENT_STYLES as readonly string[]).includes(style)) return badRequest();
  const outcome = await ctx.runMutation(internal.functions.textGroups.setGroupEngagement, {
    groupKey: await groupKeyOf(line, groupId),
    style: style as Engagement,
    setBy,
  });
  return json(outcome === "set" ? { ok: true } : { ok: false });
}
