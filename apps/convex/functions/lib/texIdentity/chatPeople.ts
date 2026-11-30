/**
 * Who a group chat's turn is from and who is in it, by handle, for the marks Context sets on that turn over Tex's MCP
 * door (`apps/mcp/src/tools/texTurnMarks.js`; `docs/decisions/texting-assistant/tex-service.md`): `from`, the tagger
 * an email or calendar change is held for, and `people`, who one may be offered to (`apps/mcp/src/tools/offerFor.js`).
 * In-process the texting Worker hands these in the turn's body, from the tag's mint; over the door Context asks here
 * and never reads them from a call.
 *
 * Only a group chat's live grant, never a job's run token. `from` is the tagger's handle only on the token minted for
 * an account holder's own tag (the grant's person, or a home-only grant's `taggerId`); a guest's or an invited person's
 * tag acts for nobody's own account, so it names nobody, as the in-process turn's `from: ""` does. `people` is everyone
 * with an account the tag was minted for (the tagger, then `coViewerIds`, or a home-only chat's `homeUsers`), each by
 * the handle of their personal workspace, at most the chat's 32. Every refusal is the same `null`.
 */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { resolveLiveGrant } from "../controlPlane/liveGrants";
import { handleFor } from "../../texPage";

const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
/** Most people a chat names (`textGroups.ts` `MAX_GROUP_PARTICIPANTS`). */
const MAX_PEOPLE = 32;

export type ChatPeople = { from: string; people: string[] };

export async function chatPeopleHandler(ctx: QueryCtx, args: { hashedAccessToken: string }): Promise<ChatPeople | null> {
  const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
  if (live === null || live.grant.clientId !== TEXTS_GROUP_CLIENT_ID) return null;
  const group = live.grant.texGroup;
  if (group === undefined) return null;
  const chat = await ctx.db.get(group.groupId);
  if (chat === null) return null;
  const tagger = group.homeOnly === true ? group.taggerId : live.grant.userId;
  // Only the newest own tag of an account holder is theirs; a guest or invited person acts through the grant.
  const own = group.ownTagToken !== undefined && group.ownTagToken === args.hashedAccessToken && group.guestTagger !== true && group.guestPhone === undefined && tagger !== undefined;
  const minted = group.homeOnly === true ? (chat.homeUsers ?? []) : group.coViewerIds;
  const ids = [...new Set<Id<"users">>([...(tagger === undefined ? [] : [tagger]), ...minted])].slice(0, MAX_PEOPLE);
  const from = own && tagger !== undefined ? await handleFor(ctx, tagger) : "";
  const people: string[] = [];
  for (const userId of ids) {
    const handle = await handleFor(ctx, userId);
    if (handle !== "" && !people.includes(handle)) people.push(handle);
  }
  return { from, people };
}
